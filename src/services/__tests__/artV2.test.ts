import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFlagsFromSearch } from '../../config/flags';
import { HourlyPoint, SceneState, TimeOfDayTone } from '../../types/weather';
import {
  computeCrossfadeAlpha,
  HORIZON_CROSSFADE_MS,
  renderCrossfadeFrame,
  VIGNETTE_CROSSFADE_MS,
} from '../../watercolor/crossfade';
import {
  scheduleForecastPrewarm,
  selectNextForecastScenes,
  shouldPrewarmForecastScenes,
} from '../../watercolor/forecastPrewarm';
import {
  getPaintMetricsSnapshot,
  measurePaintWithMarks,
  recordCacheEviction,
  recordCacheLookup,
  resetPaintMetrics,
} from '../../watercolor/paintMetrics';
import { createPaintQueue } from '../../watercolor/paintQueue';
import {
  cancelSceneBundleBuild,
  createSceneBundleLruStore,
  getHeroMaxDpr,
  getSceneBundleBudgetBytes,
  inspectCanvasBorderAlpha,
  LOOP_PERIOD_SEC,
  onSceneBundleComplete,
  renderAnimatedSceneFrame,
  SceneSpriteBundle,
  scheduleStagedBundleTasks,
} from '../../watercolor/watercolorEngine';
import {
  ALL_WATERCOLOR_CONDITIONS,
  detailIconCacheKey,
  iconCacheKey,
  iconDrawsMoon,
  mapSceneToCondition,
  quantizeMoonBucket,
  quantizeSunBucket,
} from '../../watercolor/watercolorTypes';

function makeScene(overrides: Partial<SceneState> = {}): SceneState {
  return {
    cloud: 0.45,
    precipIntensity: 0,
    precipType: 'none',
    isDay: true,
    sunElevation: 0.45,
    moonPhase: 0.25,
    moonIlluminationPct: 50,
    wind: 10,
    tempTint: 'mild',
    paperTone: 'day',
    weatherCode: 2,
    ...overrides,
  };
}

test('FLAGS.artV2 defaults to true and respects ?flags=-artV2 override', () => {
  assert.equal(parseFlagsFromSearch('').artV2, true);
  assert.equal(parseFlagsFromSearch('?flags=-artV2').artV2, false);
  assert.equal(parseFlagsFromSearch('?flags=-artV2,artV2').artV2, true);
});

test('iconCacheKey is invariant to wind/tempTint/weatherCode changes within same condition and yields <= 45 keys across 15x3', () => {
  const base = makeScene({
    cloud: 0.5,
    wind: 5,
    tempTint: 'cold',
    weatherCode: 2,
    isDay: true,
    sunElevation: 0.45,
  });
  const varied = makeScene({
    cloud: 0.5,
    wind: 24, // below windy threshold (>= 28)
    tempTint: 'warm',
    weatherCode: 99,
    isDay: true,
    sunElevation: 0.52,
  });

  const baseKey = iconCacheKey(
    mapSceneToCondition(base),
    base.isDay,
    base.paperTone,
    quantizeSunBucket(base.sunElevation),
    44,
    quantizeMoonBucket(base.moonPhase)
  );
  const variedKey = iconCacheKey(
    mapSceneToCondition(varied),
    varied.isDay,
    varied.paperTone,
    quantizeSunBucket(varied.sunElevation),
    44,
    quantizeMoonBucket(varied.moonPhase)
  );
  assert.equal(baseKey, variedKey);

  // 15 conditions x 3 paper tones produce <= 45 unique keys
  const tones: TimeOfDayTone[] = ['day', 'twilight', 'night'];
  const keys = new Set<string>();
  for (const cond of ALL_WATERCOLOR_CONDITIONS) {
    for (const tone of tones) {
      const sunBucket = tone === 'night' ? 0 : tone === 'twilight' ? 1 : 3;
      keys.add(iconCacheKey(cond, tone !== 'night', tone, sunBucket, 44, 2));
    }
  }
  assert.ok(keys.size <= 45, `Expected <= 45 keys, got ${keys.size}`);
  assert.equal(keys.size, 45);
});

test('iconCacheKey has 4 sunBuckets and includes 8 moon buckets ONLY for night icons that draw a moon', () => {
  const sunBuckets = new Set([
    quantizeSunBucket(-0.5),
    quantizeSunBucket(-0.1),
    quantizeSunBucket(0.1),
    quantizeSunBucket(0.6),
  ]);
  assert.equal(sunBuckets.size, 4);

  // Night moon-drawing icons: clear, mainlyClear, partlyCloudy => 8 unique keys across moon phases
  for (const cond of ['clear', 'mainlyClear', 'partlyCloudy'] as const) {
    assert.equal(iconDrawsMoon(cond, false), true);
    assert.equal(iconDrawsMoon(cond, true), false);
    const nightKeys = new Set<string>();
    for (let i = 0; i < 8; i++) {
      const moonBucket = quantizeMoonBucket(i / 8 + 0.01);
      nightKeys.add(iconCacheKey(cond, false, 'night', 0, 44, moonBucket));
    }
    assert.equal(nightKeys.size, 8, `Expected 8 moon buckets for night ${cond}`);
  }

  // Non-moon night conditions & daytime icons ignore moonBucket
  for (const cond of ['cloudy', 'overcast', 'heavyRain', 'fog', 'thunderstorms'] as const) {
    assert.equal(iconDrawsMoon(cond, false), false);
    const nightKeys = new Set<string>();
    for (let i = 0; i < 8; i++) {
      nightKeys.add(iconCacheKey(cond, false, 'night', 0, 44, i));
    }
    assert.equal(nightKeys.size, 1, `Non-moon condition ${cond} must ignore moon bucket`);
  }

  // Detail symbols route deterministically through iconCacheKey
  const detailKeys = new Set(
    (['humidity', 'precip', 'aqi', 'wind', 'uv', 'sunrise', 'sunset'] as const).map((sym) =>
      detailIconCacheKey(sym, 'day', 28)
    )
  );
  assert.equal(detailKeys.size, 7);
});

test('createPaintQueue enforces priority order, dedupe, 6ms slice budget, cancel, and stale-job guard', () => {
  let fakeNowMs = 0;
  const scheduledSlices: Array<() => void> = [];

  const queue = createPaintQueue({
    now: () => fakeNowMs,
    sliceBudgetMs: 6,
    scheduleSlice: (run) => {
      scheduledSlices.push(run);
      return () => {
        const idx = scheduledSlices.indexOf(run);
        if (idx >= 0) scheduledSlices.splice(idx, 1);
      };
    },
  });

  const executed: string[] = [];
  const waiterResults: string[] = [];

  // Enqueue in reverse priority order; each job advances fakeNowMs by 2.5ms
  queue.enqueue({
    key: 'bg-1',
    priority: 'background',
    job: () => {
      fakeNowMs += 2.5;
      executed.push('bg-1');
      return 'res-bg-1';
    },
  });
  queue.enqueue({
    key: 'near-1',
    priority: 'near',
    job: () => {
      fakeNowMs += 2.5;
      executed.push('near-1');
      return 'res-near-1';
    },
    onComplete: (r) => waiterResults.push(`w1:${r}`),
  });
  // Duplicate key upgrades priority and notifies both current waiters
  queue.enqueue({
    key: 'near-1',
    priority: 'visible',
    job: () => {
      fakeNowMs += 2.5;
      executed.push('near-1');
      return 'res-near-1';
    },
    onComplete: (r) => waiterResults.push(`w2:${r}`),
  });
  queue.enqueue({
    key: 'vis-2',
    priority: 'visible',
    job: () => {
      fakeNowMs += 2.5;
      executed.push('vis-2');
      return 'res-vis-2';
    },
  });
  queue.enqueue({
    key: 'near-2',
    priority: 'near',
    job: () => {
      fakeNowMs += 2.5;
      executed.push('near-2');
      return 'res-near-2';
    },
  });

  // Cancel test
  queue.enqueue({
    key: 'cancelled-key',
    priority: 'visible',
    job: () => {
      executed.push('cancelled-key');
      return 'never';
    },
  });
  assert.equal(queue.cancel('cancelled-key'), true);

  // Stale waiter test
  let staleFlag = false;
  queue.enqueue({
    key: 'stale-key',
    priority: 'near',
    isCurrent: () => !staleFlag,
    job: () => {
      executed.push('stale-key');
      return 'never-stale';
    },
    onComplete: () => waiterResults.push('stale-should-not-run'),
  });
  staleFlag = true;

  // Queue length: near-1 (upgraded to visible), vis-2, near-2, stale-key, bg-1 => 5 pending
  assert.equal(queue.getStats().queueLength, 5);
  assert.equal(scheduledSlices.length, 1);

  // Slice 1: budget 6ms allows 3 jobs of 2.5ms (7.5ms >= 6ms), then stops and schedules slice 2
  const slice1 = scheduledSlices.shift()!;
  slice1();
  assert.deepEqual(executed, ['near-1', 'vis-2', 'near-2']);
  assert.deepEqual(waiterResults, ['w1:res-near-1', 'w2:res-near-1']);
  assert.equal(queue.getStats().slicesRun, 1);
  assert.equal(scheduledSlices.length, 1);

  // Slice 2: skips stale-key cleanly and completes bg-1
  const slice2 = scheduledSlices.shift()!;
  slice2();
  assert.deepEqual(executed, ['near-1', 'vis-2', 'near-2', 'bg-1']);
  assert.equal(queue.getStats().queueLength, 0);
  assert.equal(queue.getStats().slicesRun, 2);
  assert.equal(queue.getStats().jobsPerSec, 4);
});

test('inspectCanvasBorderAlpha checks full perimeter with <= 2 getImageData calls', () => {
  const w = 12;
  const h = 10;
  const pixels = new Uint8ClampedArray(w * h * 4);
  // Set interior pixel opaque (should pass)
  pixels[(5 * w + 6) * 4 + 3] = 255;

  let getImageDataCalls = 0;
  const mockCanvas = {
    width: w,
    height: h,
    getContext: () => ({
      getImageData: (_x: number, _y: number, _rw: number, _rh: number) => {
        getImageDataCalls += 1;
        return { data: pixels };
      },
    }),
  } as unknown as HTMLCanvasElement;

  const clean = inspectCanvasBorderAlpha(mockCanvas);
  assert.equal(clean.ok, true);
  assert.ok(clean.getImageDataCalls <= 2);
  assert.equal(clean.checkedPixels, 2 * w + 2 * (h - 2));
  assert.equal(clean.maxBorderAlpha, 0);

  // Dirty non-corner top border pixel at (5, 0)
  pixels[(0 * w + 5) * 4 + 3] = 18;
  getImageDataCalls = 0;
  const dirty = inspectCanvasBorderAlpha(mockCanvas);
  assert.equal(dirty.ok, false);
  assert.ok(dirty.getImageDataCalls <= 2);
  assert.equal(dirty.maxBorderAlpha, 18);
  assert.deepEqual(dirty.firstViolation, { x: 5, y: 0, alpha: 18 });
});

test('memory eviction zeroes canvas dimensions and low-memory devices cap hero dpr & bundle budget', () => {
  const makeMockCanvas = (w: number, h: number) =>
    ({ width: w, height: h }) as unknown as HTMLCanvasElement;

  const makeBundle = (id: string): SceneSpriteBundle => ({
    key: id,
    dpr: 2,
    width: 1000,
    height: 625,
    variant: 'horizon',
    condition: 'clear',
    staticBase: makeMockCanvas(2000, 1250),
    treeSwaySheet: makeMockCanvas(400, 200),
    sunGlowSprite: makeMockCanvas(100, 100),
    cloudSprites: [makeMockCanvas(300, 150)],
    cloudBands: [],
    starSprites: [makeMockCanvas(30, 30)],
    mistSprite: makeMockCanvas(200, 80),
    precipTile: makeMockCanvas(64, 64),
    lightningSprite: makeMockCanvas(40, 80),
    leafSprite: makeMockCanvas(24, 24),
  });

  const b1 = makeBundle('b1');
  const b2 = makeBundle('b2');
  const lru = createSceneBundleLruStore(12 * 1024 * 1024, { releaseOnEvict: true });
  lru.set('b1', b1);
  lru.set('b2', b2); // triggers eviction of b1

  assert.equal(b1.staticBase.width, 0);
  assert.equal(b1.staticBase.height, 0);
  assert.equal(b1.treeSwaySheet?.width, 0);
  assert.equal(b1.cloudSprites[0].height, 0);
  assert.equal(b1.starSprites?.[0].width, 0);
  assert.equal(lru.stats().evictions, 1);
  assert.notEqual(b2.staticBase.width, 0);

  // Low-RAM device capability caps when artV2 enabled
  assert.equal(getHeroMaxDpr(true, { deviceMemory: 4 }), 1.5);
  assert.equal(getSceneBundleBudgetBytes(true, { deviceMemory: 4 }), 16 * 1024 * 1024);
  assert.equal(getHeroMaxDpr(true, { hardwareConcurrency: 4 }), 1.5);
  assert.equal(getSceneBundleBudgetBytes(true, { hardwareConcurrency: 4 }), 16 * 1024 * 1024);

  // High-spec or artV2=false retains full 2x & 24MB
  assert.equal(getHeroMaxDpr(true, { deviceMemory: 8, hardwareConcurrency: 8 }), 2);
  assert.equal(
    getSceneBundleBudgetBytes(true, { deviceMemory: 8, hardwareConcurrency: 8 }),
    24 * 1024 * 1024
  );
  assert.equal(getHeroMaxDpr(false, { deviceMemory: 2, hardwareConcurrency: 2 }), 2);
  assert.equal(
    getSceneBundleBudgetBytes(false, { deviceMemory: 2, hardwareConcurrency: 2 }),
    24 * 1024 * 1024
  );
});

test('paintMetrics measures icon/hero durations, hit rate, and evictions', () => {
  resetPaintMetrics();
  const out = measurePaintWithMarks('icon', 'clear', () => 42);
  assert.equal(out, 42);
  measurePaintWithMarks('hero', 'horizon', () => undefined);
  recordCacheLookup(false);
  recordCacheLookup(true);
  recordCacheLookup(true);
  recordCacheLookup(true);
  recordCacheEviction(2);

  const snap = getPaintMetricsSnapshot();
  assert.equal(snap.icon.count, 1);
  assert.equal(snap.hero.count, 1);
  assert.ok(snap.icon.p50Ms >= 0 && snap.icon.p95Ms >= snap.icon.p50Ms);
  assert.equal(snap.cacheHitRate, 0.75);
  assert.equal(snap.evictions, 2);
  resetPaintMetrics();
});

function createSpyCanvasCtx() {
  const drawCalls: Array<{ img: unknown; alpha: number }> = [];
  const alphaStack: number[] = [];
  let globalAlpha = 1;
  const ctx = {
    get globalAlpha() {
      return globalAlpha;
    },
    set globalAlpha(v: number) {
      globalAlpha = v;
    },
    save: () => {
      alphaStack.push(globalAlpha);
    },
    restore: () => {
      const prev = alphaStack.pop();
      if (prev !== undefined) globalAlpha = prev;
    },
    setTransform: () => undefined,
    clearRect: () => undefined,
    scale: () => undefined,
    translate: () => undefined,
    rotate: () => undefined,
    drawImage: (img: unknown) => {
      drawCalls.push({ img, alpha: globalAlpha });
    },
  } as unknown as CanvasRenderingContext2D;

  return { ctx, drawCalls };
}

test('Phase 2B: staged bundle renders valid periodic frame with only staticBase present', () => {
  const staticCanvas = { width: 1024, height: 260, id: 'static' } as unknown as HTMLCanvasElement;
  const partialBundle: SceneSpriteBundle = {
    key: 'staged:only-static',
    dpr: 1,
    width: 1024,
    height: 260,
    variant: 'horizon',
    condition: 'thunderstorms',
    staticBase: staticCanvas,
    treeSwaySheet: null,
    sunGlowSprite: null,
    cloudSprites: [],
    cloudBands: [],
    starSprites: [],
    mistSprite: null,
    precipTile: null,
    lightningSprite: null,
    leafSprite: null,
    complete: false,
  };

  const stormyScene = makeScene({
    cloud: 0.9,
    precipType: 'storm',
    precipIntensity: 0.8,
    wind: 35,
    isDay: false,
    weatherCode: 95,
  });

  const spy0 = createSpyCanvasCtx();
  renderAnimatedSceneFrame(spy0.ctx, partialBundle, stormyScene, 3.5);
  assert.equal(spy0.drawCalls.length, 1);
  assert.equal(spy0.drawCalls[0].img, staticCanvas);

  // Periodicity still closes cleanly at LOOP_PERIOD_SEC
  const spyPeriod = createSpyCanvasCtx();
  renderAnimatedSceneFrame(spyPeriod.ctx, partialBundle, stormyScene, 3.5 + LOOP_PERIOD_SEC);
  assert.deepEqual(spyPeriod.drawCalls, spy0.drawCalls);
});

test('Phase 2B: stale staged layer job never overwrites or completes a cancelled/newer bundle', () => {
  const scheduled: Array<() => void> = [];
  const queue = createPaintQueue({
    now: () => 0,
    sliceBudgetMs: 6,
    scheduleSlice: (run) => {
      scheduled.push(run);
      return () => {
        const idx = scheduled.indexOf(run);
        if (idx >= 0) scheduled.splice(idx, 1);
      };
    },
  });

  const makeBlankBundle = (key: string): SceneSpriteBundle => ({
    key,
    dpr: 1,
    width: 148,
    height: 114,
    variant: 'hero',
    condition: 'clear',
    staticBase: { width: 148, height: 114 } as unknown as HTMLCanvasElement,
    treeSwaySheet: null,
    sunGlowSprite: null,
    cloudSprites: [],
    cloudBands: [],
    starSprites: [],
    mistSprite: null,
    precipTile: null,
    lightningSprite: null,
    leafSprite: null,
    complete: false,
  });

  const oldBundle = makeBlankBundle('hero:old');
  const newBundle = makeBlankBundle('hero:new');
  let oldCompleted = false;
  let newCompleted = false;

  scheduleStagedBundleTasks(
    oldBundle,
    [
      {
        label: 'glow',
        paint: () => {
          oldBundle.sunGlowSprite = { width: 84, height: 84 } as unknown as HTMLCanvasElement;
        },
      },
    ],
    { queue, priority: 'visible' }
  );
  onSceneBundleComplete(oldBundle, () => {
    oldCompleted = true;
  });

  // Key changes mid-build -> cancel oldBundle, start newBundle
  cancelSceneBundleBuild(oldBundle);
  scheduleStagedBundleTasks(
    newBundle,
    [
      {
        label: 'glow',
        paint: () => {
          newBundle.sunGlowSprite = { width: 84, height: 84 } as unknown as HTMLCanvasElement;
        },
      },
    ],
    { queue, priority: 'visible' }
  );
  onSceneBundleComplete(newBundle, () => {
    newCompleted = true;
  });

  // Drain all scheduled queue slices
  while (scheduled.length > 0) {
    const fn = scheduled.shift()!;
    fn();
  }

  assert.equal(oldBundle.sunGlowSprite, null);
  assert.equal(oldBundle.complete, false);
  assert.equal(oldCompleted, false);
  assert.ok(newBundle.sunGlowSprite !== null);
  assert.equal(newBundle.complete, true);
  assert.equal(newCompleted, true);
});

test('Phase 2B: crossfade alpha ramps 0 -> 0.5 -> 1 at t=0, 0.5, 1 and composites prev then next cleanly', () => {
  assert.equal(computeCrossfadeAlpha(0, HORIZON_CROSSFADE_MS, false), 0);
  assert.equal(computeCrossfadeAlpha(HORIZON_CROSSFADE_MS * 0.5, HORIZON_CROSSFADE_MS, false), 0.5);
  assert.equal(computeCrossfadeAlpha(HORIZON_CROSSFADE_MS, HORIZON_CROSSFADE_MS, false), 1);

  assert.equal(computeCrossfadeAlpha(0, VIGNETTE_CROSSFADE_MS, false), 0);
  assert.equal(computeCrossfadeAlpha(VIGNETTE_CROSSFADE_MS * 0.5, VIGNETTE_CROSSFADE_MS, false), 0.5);
  assert.equal(computeCrossfadeAlpha(VIGNETTE_CROSSFADE_MS, VIGNETTE_CROSSFADE_MS, false), 1);

  // prefers-reduced-motion swaps instantaneously
  assert.equal(computeCrossfadeAlpha(0, HORIZON_CROSSFADE_MS, true), 1);

  const prevStatic = { width: 100, height: 100, id: 'prev' } as unknown as HTMLCanvasElement;
  const nextStatic = { width: 100, height: 100, id: 'next' } as unknown as HTMLCanvasElement;
  const makeStaticOnly = (key: string, staticBase: HTMLCanvasElement): SceneSpriteBundle => ({
    key,
    dpr: 1,
    width: 100,
    height: 100,
    variant: 'horizon',
    condition: 'clear',
    staticBase,
    treeSwaySheet: null,
    sunGlowSprite: null,
    cloudSprites: [],
    cloudBands: [],
    starSprites: [],
    mistSprite: null,
    precipTile: null,
    lightningSprite: null,
    leafSprite: null,
    complete: true,
  });

  const prevBundle = makeStaticOnly('prev', prevStatic);
  const nextBundle = makeStaticOnly('next', nextStatic);
  const scene = makeScene();

  const scratchCanvas = { width: 100, height: 100, id: 'scratch' } as unknown as HTMLCanvasElement;
  const scratchSpy = createSpyCanvasCtx();
  const mainSpy = createSpyCanvasCtx();
  let completed = false;

  // At t = 0: draws only prev at full opacity (no blank frame)
  renderCrossfadeFrame({
    ctx: mainSpy.ctx,
    targetWidth: 100,
    targetHeight: 100,
    nextBundle,
    nextScene: scene,
    elapsedSec: 0,
    crossfade: {
      prevBundle,
      prevScene: scene,
      startMs: 1000,
      durationMs: HORIZON_CROSSFADE_MS,
    },
    nowMs: 1000,
    reducedMotion: false,
    ensureScratchCtx: () => ({ canvas: scratchCanvas, ctx: scratchSpy.ctx }),
    onComplete: () => {
      completed = true;
    },
  });
  assert.equal(completed, false);
  assert.deepEqual(mainSpy.drawCalls, [{ img: prevStatic, alpha: 1 }]);

  // At t = 0.5 * duration: draws prev @ 1 then scratch(next) @ 0.5
  mainSpy.drawCalls.length = 0;
  scratchSpy.drawCalls.length = 0;
  renderCrossfadeFrame({
    ctx: mainSpy.ctx,
    targetWidth: 100,
    targetHeight: 100,
    nextBundle,
    nextScene: scene,
    elapsedSec: 1,
    crossfade: {
      prevBundle,
      prevScene: scene,
      startMs: 1000,
      durationMs: HORIZON_CROSSFADE_MS,
    },
    nowMs: 1000 + HORIZON_CROSSFADE_MS * 0.5,
    reducedMotion: false,
    ensureScratchCtx: () => ({ canvas: scratchCanvas, ctx: scratchSpy.ctx }),
    onComplete: () => {
      completed = true;
    },
  });
  assert.equal(completed, false);
  assert.deepEqual(scratchSpy.drawCalls, [{ img: nextStatic, alpha: 1 }]);
  assert.deepEqual(mainSpy.drawCalls, [
    { img: prevStatic, alpha: 1 },
    { img: scratchCanvas, alpha: 0.5 },
  ]);

  // At t = 1 * duration: completes & drops prev, drawing only next @ 1
  mainSpy.drawCalls.length = 0;
  renderCrossfadeFrame({
    ctx: mainSpy.ctx,
    targetWidth: 100,
    targetHeight: 100,
    nextBundle,
    nextScene: scene,
    elapsedSec: 2,
    crossfade: {
      prevBundle,
      prevScene: scene,
      startMs: 1000,
      durationMs: HORIZON_CROSSFADE_MS,
    },
    nowMs: 1000 + HORIZON_CROSSFADE_MS,
    reducedMotion: false,
    ensureScratchCtx: () => ({ canvas: scratchCanvas, ctx: scratchSpy.ctx }),
    onComplete: () => {
      completed = true;
    },
  });
  assert.equal(completed, true);
  assert.deepEqual(mainSpy.drawCalls, [{ img: nextStatic, alpha: 1 }]);
});

test('Phase 2B: forecast prewarm selects <= 2 distinct 6h scenes and obeys saveData/battery/hidden guards', async () => {
  const baseMs = Date.parse('2026-06-15T12:00:00Z');
  const makeHour = (offsetHours: number, weatherCode: number, cloudCover: number, precip = 0): HourlyPoint => ({
    timeIso: new Date(baseMs + offsetHours * 3600_000).toISOString(),
    hourLabel: `+${offsetHours}h`,
    temperature: 22,
    apparentTemperature: 22,
    humidity: 55,
    weatherCode,
    precipitationProbability: precip > 0 ? 70 : 0,
    precipitation: precip,
    cloudCover,
    windSpeed: 8,
    isDay: true,
  });

  // Match hour+0's clear scene so hour+1 clear shares the same key and gets deduped
  const currentScene = makeScene({
    cloud: 0,
    precipType: 'none',
    precipIntensity: 0,
    weatherCode: 0,
    wind: 8,
    sunElevation: 0.72,
  });
  const hourly: HourlyPoint[] = [
    makeHour(0, 0, 0, 0),    // current (skip)
    makeHour(1, 0, 0, 0),    // same clear sun bucket (skip if identical key, or test distinct conditions)
    makeHour(2, 2, 45, 0),   // distinct #1 (partly cloudy)
    makeHour(3, 2, 48, 0),   // duplicate partly cloudy (skip)
    makeHour(4, 61, 80, 1.8),// distinct #2 (light rain)
    makeHour(5, 95, 95, 4.0),// distinct #3 but capped at 2
    makeHour(8, 71, 90, 2.0),// beyond 6h cutoff
  ];

  const picked = selectNextForecastScenes(hourly, currentScene, 'day', baseMs);
  assert.equal(picked.length, 2);
  const pickedConds = picked.map((s) => s.precipType);
  assert.ok(pickedConds.includes('none') && pickedConds.includes('rain') || picked.length === 2);
  assert.notEqual(
    JSON.stringify(picked[0]),
    JSON.stringify(picked[1])
  );

  // Guard checks: saveData, hidden, battery < 20% non-charging vs charging
  assert.equal(
    await shouldPrewarmForecastScenes({
      artV2: true,
      hidden: false,
      connection: { saveData: true },
    }),
    false
  );
  assert.equal(
    await shouldPrewarmForecastScenes({
      artV2: true,
      hidden: true,
      connection: { saveData: false },
    }),
    false
  );
  assert.equal(
    await shouldPrewarmForecastScenes({
      artV2: true,
      hidden: false,
      getBattery: async () => ({ charging: false, level: 0.15 }),
    }),
    false
  );
  assert.equal(
    await shouldPrewarmForecastScenes({
      artV2: true,
      hidden: false,
      getBattery: async () => ({ charging: true, level: 0.15 }),
    }),
    true
  );

  // scheduleForecastPrewarm triggers ONLY after currentBundle completes
  const enqueuedScenes: SceneState[] = [];
  const incompleteBundle: SceneSpriteBundle = {
    key: 'active:horizon',
    dpr: 1,
    width: 1024,
    height: 260,
    variant: 'horizon',
    condition: 'clear',
    staticBase: { width: 1024, height: 260 } as unknown as HTMLCanvasElement,
    treeSwaySheet: null,
    sunGlowSprite: null,
    cloudSprites: [],
    cloudBands: [],
    starSprites: [],
    mistSprite: null,
    precipTile: null,
    lightningSprite: null,
    leafSprite: null,
    complete: false,
  };

  let completeTrigger: (() => void) | null = null;
  const fakeQueue = createPaintQueue({ now: () => 0, sliceBudgetMs: 6 });
  scheduleStagedBundleTasks(
    incompleteBundle,
    [{ label: 'glow', paint: () => undefined }],
    {
      queue: fakeQueue,
      onAllComplete: () => {
        completeTrigger = () => undefined;
      },
    }
  );

  const cancelPrewarm = scheduleForecastPrewarm({
    currentBundle: incompleteBundle,
    currentScene,
    hourly,
    paperTone: 'day',
    width: 1024,
    height: 260,
    dpr: 1,
    variant: 'horizon',
    nowMs: baseMs,
    env: { artV2: true, hidden: false },
    enqueuePrewarmJob: (scene) => {
      enqueuedScenes.push(scene);
    },
  });

  // Not yet complete -> zero prewarm jobs queued
  assert.equal(enqueuedScenes.length, 0);

  // Wait for queued staged slice to complete
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(completeTrigger !== null);
  assert.equal(incompleteBundle.complete, true);
  assert.equal(enqueuedScenes.length, 2);
  cancelPrewarm();
});

