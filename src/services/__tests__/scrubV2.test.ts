import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  computeNextScrubHourFromKey,
  formatScrubAriaValueText,
} from '../../components/HourlySkyArc';
import { FLAGS, parseFlagsFromSearch } from '../../config/flags';
import {
  createScrubStore,
  SCRUB_HIDDEN_TIMEOUT_MS,
  SCRUB_IDLE_TIMEOUT_MS,
  scrubTimeToHourIndex,
} from '../../state/scrubStore';
import { HourlyPoint, SceneState } from '../../types/weather';
import {
  interpolateScene,
  quantizeScrubTime,
  sampleInterpolatedScene,
} from '../../watercolor/scrubScene';
import {
  ALL_WATERCOLOR_CONDITIONS,
} from '../../watercolor/watercolorTypes';
import {
  createThemeController,
  resolveSkyTheme,
  WINDOW_TINT_MAX_ALPHA,
} from '../skyThemeService';
import {
  describeSky,
  buildBestWindow,
  extractTimeHHMM,
  findBestDryWindow,
  isDryComfortableHour,
} from '../weatherLogicEngine';

function makeScene(overrides: Partial<SceneState> = {}): SceneState {
  return {
    cloud: 0.2,
    precipIntensity: 0,
    precipType: 'none',
    isDay: true,
    sunElevation: 0.4,
    moonPhase: 0.2,
    moonIlluminationPct: 25,
    wind: 8,
    tempTint: 'mild',
    paperTone: 'day',
    weatherCode: 1,
    ...overrides,
  };
}

function makeHourlyPoint(hour: number, overrides: Partial<HourlyPoint> = {}): HourlyPoint {
  const hNorm = ((hour % 24) + 24) % 24;
  const hh = String(hNorm).padStart(2, '0');
  return {
    timeIso: `2026-06-15T${hh}:00`,
    hourLabel: `${hh}:00`,
    temperature: 20,
    apparentTemperature: 19,
    humidity: 50,
    precipitationProbability: 10,
    precipitation: 0,
    cloudCover: 20,
    weatherCode: 1,
    windSpeed: 10,
    isDay: hNorm >= 6 && hNorm <= 20,
    ...overrides,
  };
}

function createFakeTimerHarness() {
  let now = 1_000_000;
  let nextId = 1;
  const tasks = new Map<number, { runAt: number; cb: () => void }>();

  const setTimeoutFn = (cb: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const id = nextId++;
    tasks.set(id, { runAt: now + ms, cb });
    return id as unknown as ReturnType<typeof setTimeout>;
  };

  const clearTimeoutFn = (id: ReturnType<typeof setTimeout>): void => {
    tasks.delete(id as unknown as number);
  };

  const advanceBy = (ms: number) => {
    const target = now + ms;
    while (true) {
      let earliestId: number | null = null;
      let earliestRunAt = Infinity;
      for (const [id, task] of tasks.entries()) {
        if (task.runAt <= target && task.runAt < earliestRunAt) {
          earliestRunAt = task.runAt;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const task = tasks.get(earliestId)!;
      tasks.delete(earliestId);
      now = task.runAt;
      task.cb();
    }
    now = target;
  };

  return { setTimeoutFn, clearTimeoutFn, advanceBy, pendingCount: () => tasks.size };
}

test('FLAGS.scrubV2 defaults true and parses negative overrides cleanly', () => {
  assert.equal(FLAGS.scrubV2, true);
  const disabled = parseFlagsFromSearch('?flags=-scrubV2,-artV2');
  assert.equal(disabled.scrubV2, false);
  assert.equal(disabled.artV2, false);
  assert.equal(disabled.themeV2, true);
});

test('scrubStore manages setScrub, pin, clear, context sync, idle 5m, and hidden 60s timeouts', () => {
  const timers = createFakeTimerHarness();
  const store = createScrubStore({
    setTimeout: timers.setTimeoutFn,
    clearTimeout: timers.clearTimeoutFn,
  });

  let notifications = 0;
  const unsub = store.subscribe(() => {
    notifications += 1;
  });

  assert.deepEqual(store.getSnapshot(), { t: null, mode: 'idle' });

  store.syncContext('ist:1000');
  store.setScrub(30); // clamps to 23
  assert.deepEqual(store.getSnapshot(), { t: 23, mode: 'scrubbing' });
  assert.equal(notifications, 1);

  store.setScrub(-4); // clamps to 0
  assert.deepEqual(store.getSnapshot(), { t: 0, mode: 'scrubbing' });

  store.pin(14.3);
  assert.deepEqual(store.getSnapshot(), { t: 14.3, mode: 'pinned' });
  assert.equal(scrubTimeToHourIndex(14.3), 14);
  assert.equal(scrubTimeToHourIndex(14.6), 15);

  // Syncing with same context keeps pinned state
  store.syncContext('ist:1000');
  assert.equal(store.getSnapshot().mode, 'pinned');

  // New fetchedAt clears pinned state
  store.syncContext('ist:2000');
  assert.deepEqual(store.getSnapshot(), { t: null, mode: 'idle' });
  assert.equal(timers.pendingCount(), 0);

  // 5-min idle timeout resets on activity
  store.setScrub(5);
  timers.advanceBy(SCRUB_IDLE_TIMEOUT_MS - 10_000);
  assert.equal(store.getSnapshot().mode, 'scrubbing');
  store.pin(6); // resets idle timer
  timers.advanceBy(20_000);
  assert.equal(store.getSnapshot().mode, 'pinned');
  timers.advanceBy(SCRUB_IDLE_TIMEOUT_MS - 20_001);
  assert.equal(store.getSnapshot().mode, 'pinned');
  timers.advanceBy(1);
  assert.deepEqual(store.getSnapshot(), { t: null, mode: 'idle' });

  // Hidden > 60s auto-clears, unless visible before 60s
  store.pin(10);
  store.handleVisibilityChange(true);
  timers.advanceBy(SCRUB_HIDDEN_TIMEOUT_MS - 1000);
  assert.equal(store.getSnapshot().mode, 'pinned');
  store.handleVisibilityChange(false); // cancels hidden timer
  timers.advanceBy(5000);
  assert.equal(store.getSnapshot().mode, 'pinned');

  store.handleVisibilityChange(true);
  timers.advanceBy(SCRUB_HIDDEN_TIMEOUT_MS);
  assert.deepEqual(store.getSnapshot(), { t: null, mode: 'idle' });

  unsub();
  store.destroy();
});

test('interpolateScene is monotonic, exact at k=0/1, switches discrete fields at k>=0.5, and quantizes t to 0.05h', () => {
  const a = makeScene({
    cloud: 0.1,
    precipIntensity: 0,
    sunElevation: 0.6,
    wind: 4,
    moonPhase: 0.1,
    moonIlluminationPct: 10,
    precipType: 'none',
    isDay: true,
    weatherCode: 1,
    tempTint: 'warm',
    paperTone: 'day',
  });
  const b = makeScene({
    cloud: 0.9,
    precipIntensity: 0.8,
    sunElevation: -0.2,
    wind: 24,
    moonPhase: 0.7,
    moonIlluminationPct: 90,
    precipType: 'rain',
    isDay: false,
    weatherCode: 63,
    tempTint: 'cold',
    paperTone: 'night',
  });

  assert.deepEqual(interpolateScene(a, b, 0), a);
  assert.deepEqual(interpolateScene(a, b, 1), b);

  const ks = [0, 0.25, 0.49, 0.5, 0.75, 1];
  const samples = ks.map((k) => interpolateScene(a, b, k));
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i].cloud >= samples[i - 1].cloud);
    assert.ok(samples[i].precipIntensity >= samples[i - 1].precipIntensity);
    assert.ok(samples[i].sunElevation <= samples[i - 1].sunElevation);
    assert.ok(samples[i].wind >= samples[i - 1].wind);
    assert.ok(samples[i].moonPhase >= samples[i - 1].moonPhase);
    assert.ok(samples[i].moonIlluminationPct >= samples[i - 1].moonIlluminationPct);
  }

  const beforeHalf = samples[2]; // k = 0.49
  const atHalf = samples[3]; // k = 0.5
  assert.equal(beforeHalf.precipType, 'none');
  assert.equal(beforeHalf.isDay, true);
  assert.equal(beforeHalf.weatherCode, 1);
  assert.equal(beforeHalf.tempTint, 'warm');
  assert.equal(beforeHalf.paperTone, 'day');

  assert.equal(atHalf.precipType, 'rain');
  assert.equal(atHalf.isDay, false);
  assert.equal(atHalf.weatherCode, 63);
  assert.equal(atHalf.tempTint, 'cold');
  assert.equal(atHalf.paperTone, 'night');

  assert.equal(quantizeScrubTime(2.024), 2);
  assert.equal(quantizeScrubTime(2.026), 2.05);
  assert.equal(quantizeScrubTime(99, 23), 23);

  const s1 = sampleInterpolatedScene([a, b], 0.51);
  const s2 = sampleInterpolatedScene([a, b], 0.52);
  assert.deepEqual(s1, s2); // both quantize to 0.5
  assert.equal(s1?.weatherCode, 63);
});

test('buildBestWindow selects daytime dry runs >= 2h, handles nulls/wind/temp/midnight, and is TZ-independent', () => {
  const origTz = process.env.TZ;
  try {
    // 1. All-dry daytime 12h
    const allDry = Array.from({ length: 12 }, (_, idx) =>
      makeHourlyPoint(8 + idx, {
        isDay: true,
        apparentTemperature: 21,
        precipitationProbability: 10,
        precipitation: 0,
        windSpeed: 12,
      })
    );
    const line1 = buildBestWindow(allDry, 'C');
    assert.equal(line1, 'En iyi kuru pencere 08:00–20:00 · hafif giysi');
    assert.ok(line1!.length <= 80);

    // Verify timezone independence
    process.env.TZ = 'America/Los_Angeles';
    const laLine = buildBestWindow(allDry, 'C');
    process.env.TZ = 'Asia/Tokyo';
    const tokyoLine = buildBestWindow(allDry, 'C');
    assert.equal(laLine, tokyoLine);

    // 2. Null precipProbability is NOT dry; picks daytime 2h run over longer night run; handles midnight rollover
    const mixed = [
      makeHourlyPoint(20, { isDay: false, precipitationProbability: 10 }),
      makeHourlyPoint(21, { isDay: false, precipitationProbability: 10 }),
      makeHourlyPoint(22, { isDay: false, precipitationProbability: 10 }),
      makeHourlyPoint(23, { isDay: false, precipitationProbability: 10 }), // 4h night run 20:00–00:00
      makeHourlyPoint(0, { isDay: false, precipitationProbability: null }), // unknown! breaks run
      makeHourlyPoint(1, { isDay: false, windSpeed: 28 }), // too windy (>=28)
      makeHourlyPoint(2, { isDay: false, apparentTemperature: 11 }), // too cold (<12)
      makeHourlyPoint(3, { isDay: false, apparentTemperature: 27 }), // too hot (>26)
      makeHourlyPoint(8, { isDay: true, precipitationProbability: 20, apparentTemperature: 14 }),
      makeHourlyPoint(9, { isDay: true, precipitationProbability: 25, apparentTemperature: 14 }),
      makeHourlyPoint(10, { isDay: true, precipitationProbability: 50 }), // >30%
      makeHourlyPoint(11, { isDay: true, precipitation: 0.2 }), // >0.1mm
    ];
    assert.equal(isDryComfortableHour(mixed[4]), false);
    assert.equal(isDryComfortableHour(mixed[5]), false);
    assert.equal(isDryComfortableHour(mixed[6]), false);
    assert.equal(isDryComfortableHour(mixed[7]), false);
    const dayBest = findBestDryWindow(mixed);
    assert.equal(dayBest?.startHHMM, '08:00');
    assert.equal(dayBest?.endHHMM, '10:00');
    assert.equal(buildBestWindow(mixed, 'C'), 'En iyi kuru pencere 08:00–10:00 · hafif ceket');

    // 3. Pure night window across midnight -> 22:00–00:00
    const nightOnly = [
      makeHourlyPoint(21, { isDay: false, precipitationProbability: 80 }),
      makeHourlyPoint(22, { isDay: false, precipitationProbability: 5, apparentTemperature: 17 }),
      makeHourlyPoint(23, { isDay: false, precipitationProbability: 5, apparentTemperature: 17 }),
    ];
    const nightWin = findBestDryWindow(nightOnly);
    assert.equal(nightWin?.startHHMM, '22:00');
    assert.equal(nightWin?.endHHMM, '00:00');
    assert.equal(extractTimeHHMM('2026-06-15T23:00'), '23:00');

    // 4. Fallback driest hour when no >=2h dry window exists
    const allWet = [
      makeHourlyPoint(14, { precipitationProbability: 75, precipitation: 1.2 }),
      makeHourlyPoint(15, { precipitationProbability: 40, precipitation: 0.2 }),
      makeHourlyPoint(16, { precipitationProbability: 90, precipitation: 2.5 }),
    ];
    const fallback = buildBestWindow(allWet, 'C');
    assert.equal(
      fallback,
      'Önümüzdeki 12 saatte kuru pencere yok; en az yağışlı saat 15:00 (%40)'
    );
    assert.ok(fallback!.length <= 80);
  } finally {
    process.env.TZ = origTz;
  }
});

test('ScrubRail keyboard helper and ARIA formatter work cleanly', () => {
  assert.equal(computeNextScrubHourFromKey(0, 'ArrowRight'), 1);
  assert.equal(computeNextScrubHourFromKey(0, 'ArrowLeft'), 0);
  assert.equal(computeNextScrubHourFromKey(23, 'ArrowRight'), 23);
  assert.equal(computeNextScrubHourFromKey(5, 'PageUp'), 11);
  assert.equal(computeNextScrubHourFromKey(20, 'PageUp'), 23);
  assert.equal(computeNextScrubHourFromKey(4, 'PageDown'), 0);
  assert.equal(computeNextScrubHourFromKey(15, 'Home'), 0);
  assert.equal(computeNextScrubHourFromKey(3, 'End'), 23);
  assert.equal(computeNextScrubHourFromKey(10, 'Tab'), null);

  const pt = makeHourlyPoint(14, {
    temperature: 8,
    weatherCode: 61,
    precipitation: 0.5,
    windSpeed: 10,
    cloudCover: 80,
  });
  const sky = describeSky({
    weatherCode: pt.weatherCode,
    cloudCover: pt.cloudCover ?? null,
    isDay: pt.isDay,
    precipitation: pt.precipitation,
    windSpeed: pt.windSpeed,
    temperature: pt.temperature,
    apparentTemperature: pt.apparentTemperature,
    timeIso: pt.timeIso,
    latitude: 41,
    longitude: 29,
    utcOffsetSeconds: 10800,
  });
  const aria = formatScrubAriaValueText(pt, sky.label, 'C');
  assert.equal(aria, '14:00, Hafif Yağmur, 8°');
});

test('resolveSkyTheme emits comma-separated --window-tint-rgb with alpha <= 0.18 and preview mode bypasses 60s limit', () => {
  for (const condition of ALL_WATERCOLOR_CONDITIONS) {
    for (const sunElevation of [-0.4, -0.05, 0.12, 0.5]) {
      const theme = resolveSkyTheme(
        makeScene({ sunElevation, isDay: sunElevation >= -0.02 }),
        condition
      );
      const rgb = theme.vars['--window-tint-rgb'];
      const rgba = theme.vars['--window-tint'];
      assert.match(rgb, /^\d{1,3}, \d{1,3}, \d{1,3}$/);
      assert.ok(rgba.startsWith(`rgba(${rgb}, `));
      const alphaMatch = rgba.match(/,\s*([\d.]+)\)$/);
      assert.ok(alphaMatch);
      const alpha = Number(alphaMatch[1]);
      assert.ok(alpha > 0 && alpha <= WINDOW_TINT_MAX_ALPHA);
    }
  }

  let nowMs = 10_000;
  const ctrl = createThemeController({ now: () => nowMs });
  const initial = ctrl.update(makeScene({ sunElevation: 0.4 }), 'clear');
  assert.ok(initial);

  // Normal mode blocks within 60s
  nowMs += 50;
  assert.equal(
    ctrl.update(makeScene({ sunElevation: 0.43 }), 'clear', { mode: 'normal' }),
    null
  );

  // Preview mode bypasses 60s cooldown and triggers on 0.01 delta
  const previewTiny = ctrl.update(makeScene({ sunElevation: 0.405 }), 'clear', {
    mode: 'preview',
  });
  assert.equal(previewTiny, null); // < 0.01

  const previewMoved = ctrl.update(makeScene({ sunElevation: 0.415 }), 'clear', {
    mode: 'preview',
  });
  assert.ok(previewMoved);
});

test('Static invariants: App does not subscribe to scrubStore, no extra rAF, and CSS shadow uses --window-tint-rgb', () => {
  const root = process.cwd();
  const appSource = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.equal(/useScrubActive|useScrubHour|useScrubMode|scrubStore\.subscribe/.test(appSource), false);

  const cssSource = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  assert.ok(cssSource.includes('.almanac-card-shadow'));
  assert.ok(cssSource.includes('--window-tint-rgb'));
  assert.equal(/\.almanac-card-shadow\s*\{[^}]*(backdrop-filter|\bfilter\b|transition[^;]*box-shadow)/s.test(cssSource), false);

  for (const relPath of [
    'src/components/WatercolorSkyStage.tsx',
    'src/components/WatercolorCanvasWidgets.tsx',
    'src/components/AmbientFrame.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, relPath), 'utf8');
    assert.equal(/\brequestAnimationFrame\b/.test(src), false, `${relPath} must not call requestAnimationFrame`);
    assert.ok(src.includes('if (canvas.width !== targetW)'), `${relPath} must guard canvas sizing`);
  }
});
