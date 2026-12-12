import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SceneState } from '../../types/weather';
import { renderAmbientOverlays } from '../../watercolor/ambient/ambientCompositor';
import {
  AMBIENT_DOWNGRADE_SUSTAIN_MS,
  AMBIENT_P95_DOWNGRADE_MS,
  AMBIENT_SESSION_STORAGE_KEY,
  AMBIENT_TRANSITION_COOLDOWN_MS,
  AMBIENT_UPGRADE_STABLE_MS,
  AmbientStorageLike,
  createAmbientGovernor,
} from '../../watercolor/ambient/ambientGovernor';
import {
  AMBIENT_MAX_SPRITE_CSS_PX,
  AMBIENT_SPRITE_BUDGET_BYTES,
  AmbientSpriteBank,
  BIRD_FRAME_COUNT,
  RIPPLE_FRAME_COUNT,
  createAmbientSpriteLruStore,
  estimateAmbientBankBytes,
  getRequiredSpriteKeys,
} from '../../watercolor/ambient/ambientPainter';
import {
  AMBIENT_LOOP_PERIOD_SEC,
  AMBIENT_STATIC_ELAPSED_SEC,
  AmbientLevel,
  evaluateStormFlash,
  filterActiveLayersForLevel,
  getAmbientSpec,
} from '../../watercolor/ambient/ambientSpec';
import {
  ALL_WATERCOLOR_CONDITIONS,
  WatercolorCondition,
} from '../../watercolor/watercolorTypes';

function makeScene(overrides: Partial<SceneState> = {}): SceneState {
  return {
    cloud: 0.25,
    precipIntensity: 0,
    precipType: 'none',
    isDay: true,
    sunElevation: 0.4,
    moonPhase: 0.25,
    moonIlluminationPct: 50,
    wind: 10,
    tempTint: 'mild',
    paperTone: 'day',
    weatherCode: 1,
    ...overrides,
  };
}

function makeMemoryStorage(): AmbientStorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
  };
}

function makeFakeSpriteBank(dpr = 2): AmbientSpriteBank {
  const sheet = (
    key: keyof AmbientSpriteBank,
    tileW: number,
    tileH: number,
    frameCount = 1
  ) => {
    const canvas = {
      width: tileW * frameCount * dpr,
      height: tileH * dpr,
    } as unknown as HTMLCanvasElement;
    return {
      key,
      canvas,
      tileWidthCss: tileW,
      tileHeightCss: tileH,
      frameCount,
      dpr,
      bytes: canvas.width * canvas.height * 4,
    };
  };

  return {
    birds: sheet('birds', 40, 28, BIRD_FRAME_COUNT),
    cloudShadow: sheet('cloudShadow', 60, 30, 1),
    shootingStar: sheet('shootingStar', 56, 26, 1),
    parallaxClouds: sheet('parallaxClouds', 64, 38, 1),
    mistTrees: sheet('mistTrees', 64, 28, 1),
    ripples: sheet('ripples', 48, 34, RIPPLE_FRAME_COUNT),
    drips: sheet('drips', 16, 28, 1),
    slantedRain: sheet('slantedRain', 24, 52, 1),
    snowFar: sheet('snowFar', 14, 14, 1),
    snowNear: sheet('snowNear', 22, 22, 1),
    stormPulse: sheet('stormPulse', 64, 44, 1),
    flashWash: sheet('flashWash', 64, 44, 1),
    bigSway: sheet('bigSway', 36, 36, 1),
    sunDrift: sheet('sunDrift', 54, 54, 1),
  };
}

function createSpyCtx() {
  interface DrawRecord {
    sx: number;
    sy: number;
    sw: number;
    sh: number;
    dx: number;
    dy: number;
    dw: number;
    dh: number;
    alpha: number;
    rot: number;
  }

  const draws: DrawRecord[] = [];
  const stateStack: Array<{ alpha: number; rot: number }> = [];
  let globalAlpha = 1;
  let currentRot = 0;

  const ctx = {
    get globalAlpha() {
      return globalAlpha;
    },
    set globalAlpha(v: number) {
      globalAlpha = v;
    },
    save: () => {
      stateStack.push({ alpha: globalAlpha, rot: currentRot });
    },
    restore: () => {
      const prev = stateStack.pop();
      if (prev) {
        globalAlpha = prev.alpha;
        currentRot = prev.rot;
      }
    },
    setTransform: () => {},
    translate: () => {},
    rotate: (rad: number) => {
      currentRot += rad;
    },
    drawImage: (
      _img: unknown,
      sx: number,
      sy: number,
      sw: number,
      sh: number,
      dx: number,
      dy: number,
      dw: number,
      dh: number
    ) => {
      draws.push({
        sx: Math.round(sx * 1000) / 1000,
        sy: Math.round(sy * 1000) / 1000,
        sw: Math.round(sw * 1000) / 1000,
        sh: Math.round(sh * 1000) / 1000,
        dx: Math.round(dx * 1000) / 1000,
        dy: Math.round(dy * 1000) / 1000,
        dw: Math.round(dw * 1000) / 1000,
        dh: Math.round(dh * 1000) / 1000,
        alpha: Math.round(globalAlpha * 1000) / 1000,
        rot: Math.round(currentRot * 1000) / 1000,
      });
    },
  } as unknown as CanvasRenderingContext2D;

  return { ctx, draws };
}

test('getAmbientSpec maps all 15 conditions day/night with integer cyclesPerLoop and valid flash caps', () => {
  const expectedKinds: Record<WatercolorCondition, string[]> = {
    clear: ['birds', 'cloudShadow'], // night uses shootingStar, tested below
    mainlyClear: ['parallaxClouds'],
    partlyCloudy: ['parallaxClouds'],
    cloudy: ['parallaxClouds'],
    overcast: ['parallaxClouds'],
    fog: ['mistTrees'],
    drizzle: ['ripples', 'drips'],
    lightRain: ['ripples', 'drips'],
    heavyRain: ['ripples', 'drips'],
    snow: ['snowFar', 'snowNear'],
    snowShowers: ['snowFar', 'snowNear'],
    thunderstorms: ['stormPulse'],
    windy: ['bigSway'],
    sunrise: ['sunDrift'],
    sunset: ['sunDrift'],
  };

  for (const condition of ALL_WATERCOLOR_CONDITIONS) {
    for (const isDay of [true, false]) {
      const scene = makeScene({
        isDay,
        paperTone: isDay ? 'day' : 'night',
        wind: condition === 'windy' ? 35 : 22,
      });
      const spec = getAmbientSpec(condition, isDay, scene);

      assert.ok(spec.layers.length > 0, `${condition} (isDay=${isDay}) must have layers`);
      for (const layer of spec.layers) {
        assert.ok(
          Number.isInteger(layer.cyclesPerLoop) && layer.cyclesPerLoop >= 1,
          `${condition} layer ${layer.kind} cyclesPerLoop=${layer.cyclesPerLoop} must be positive integer`
        );
        assert.ok(layer.fps > 0 && layer.fps <= 30, `invalid fps ${layer.fps}`);
        assert.ok(layer.count >= 1, `invalid count ${layer.count}`);
      }

      if (condition === 'clear' && !isDay) {
        assert.deepEqual(
          spec.layers.map((l) => l.kind),
          ['shootingStar']
        );
        assert.equal(spec.layers[0].cyclesPerLoop, 1);
      } else {
        const kinds = new Set(spec.layers.map((l) => l.kind));
        for (const req of expectedKinds[condition]) {
          assert.ok(kinds.has(req as never), `${condition} missing ${req}`);
        }
      }

      if (spec.flash) {
        assert.ok(spec.flash.maxAlpha <= 0.35, 'flash maxAlpha exceeds 0.35');
        assert.ok(spec.flash.maxAreaFrac <= 0.25, 'flash maxAreaFrac exceeds 0.25');
        assert.ok(spec.flash.minGapSec >= 3, 'flash minGapSec < 3');
      }
    }
  }

  // Heavy rain has denser ripples than lightRain and wind-scaled slant
  const light = getAmbientSpec('lightRain', true, makeScene({ wind: 10 }));
  const heavyCalm = getAmbientSpec('heavyRain', true, makeScene({ wind: 5 }));
  const heavyWindy = getAmbientSpec('heavyRain', true, makeScene({ wind: 36 }));
  const lightRipples = light.layers.find((l) => l.kind === 'ripples')!.count;
  const heavyRipples = heavyCalm.layers.find((l) => l.kind === 'ripples')!.count;
  assert.ok(heavyRipples > lightRipples, 'heavyRain should have denser ripples');
  const calmSlant = heavyCalm.layers.find((l) => l.variant === 'slantedRain')!.slantRad!;
  const windySlant = heavyWindy.layers.find((l) => l.variant === 'slantedRain')!.slantRad!;
  assert.ok(windySlant > calmSlant, 'heavyRain slantRad should scale with wind speed');
});

test('evaluateStormFlash respects photosensitivity caps, >=150ms soft ease, loop seam, and L1+ disable', () => {
  const stormSpec = getAmbientSpec('thunderstorms', false, makeScene({ isDay: false }));
  assert.ok(stormSpec.flash);

  // Seam t=0 and t=24 must be 0
  assert.equal(evaluateStormFlash(stormSpec.flash, 0, 0, false).active, false);
  assert.equal(evaluateStormFlash(stormSpec.flash, AMBIENT_LOOP_PERIOD_SEC, 0, false).active, false);

  // Sample across entire 24s loop at 20ms steps
  const activeTimestamps: number[] = [];
  let maxObservedAlpha = 0;
  for (let ms = 0; ms <= AMBIENT_LOOP_PERIOD_SEC * 1000; ms += 20) {
    const res = evaluateStormFlash(stormSpec.flash, ms / 1000, 0, false);
    if (res.active) {
      activeTimestamps.push(ms);
      maxObservedAlpha = Math.max(maxObservedAlpha, res.alpha);
      assert.ok(res.alpha <= 0.35, `Flash alpha ${res.alpha} exceeded 0.35`);
      assert.ok(res.areaFrac <= 0.25, `Flash areaFrac ${res.areaFrac} exceeded 0.25`);
    }
  }
  assert.ok(maxObservedAlpha > 0.2 && maxObservedAlpha <= 0.35);

  // Split into clusters and verify >= 150ms duration and >= 3s inter-flash gap
  const clusters: number[][] = [];
  for (const t of activeTimestamps) {
    const prev = clusters[clusters.length - 1];
    if (!prev || t - prev[prev.length - 1] > 100) {
      clusters.push([t]);
    } else {
      prev.push(t);
    }
  }
  assert.equal(clusters.length, 2, 'Expected 2 smooth flash pulses per 24s loop');
  for (const c of clusters) {
    const durMs = c[c.length - 1] - c[0];
    assert.ok(durMs >= 150, `Flash pulse duration ${durMs}ms must be >= 150ms`);
  }
  assert.ok(clusters[1][0] - clusters[0][clusters[0].length - 1] >= 3000);

  // Disabled at L1, L2, L3 and under reduced motion
  for (const lvl of [1, 2, 3] as AmbientLevel[]) {
    assert.equal(evaluateStormFlash(stormSpec.flash, 4.5, lvl, false).active, false);
  }
  assert.equal(evaluateStormFlash(stormSpec.flash, 4.5, 0, true).active, false);
});

test('renderAmbientOverlays guarantees periodic loop closure frame(u=0)===frame(u=1), clear-night shootingStar window, and level filtering', () => {
  const bank = makeFakeSpriteBank(2);

  for (const condition of ALL_WATERCOLOR_CONDITIONS) {
    for (const isDay of [true, false]) {
      const scene = makeScene({ isDay, wind: condition === 'heavyRain' ? 30 : 14 });
      const spec = getAmbientSpec(condition, isDay, scene);
      const spy0 = createSpyCtx();
      const spy24 = createSpyCtx();

      renderAmbientOverlays({
        ctx: spy0.ctx,
        width: 148,
        height: 114,
        dpr: 2,
        elapsedSec: 0,
        spec,
        level: 0,
        reducedMotion: false,
        bank,
      });
      renderAmbientOverlays({
        ctx: spy24.ctx,
        width: 148,
        height: 114,
        dpr: 2,
        elapsedSec: AMBIENT_LOOP_PERIOD_SEC,
        spec,
        level: 0,
        reducedMotion: false,
        bank,
      });

      assert.deepEqual(
        spy0.draws,
        spy24.draws,
        `Loop seam mismatch for ${condition} (isDay=${isDay})`
      );
    }
  }

  // Clear-night shootingStar active only in u in [0.62, 0.68]
  const nightClear = getAmbientSpec('clear', false, makeScene({ isDay: false }));
  const spyEarly = createSpyCtx();
  renderAmbientOverlays({
    ctx: spyEarly.ctx,
    width: 148,
    height: 114,
    dpr: 2,
    elapsedSec: 0.3 * AMBIENT_LOOP_PERIOD_SEC,
    spec: nightClear,
    level: 0,
    reducedMotion: false,
    bank,
  });
  assert.equal(spyEarly.draws.length, 0);

  const spyStar = createSpyCtx();
  renderAmbientOverlays({
    ctx: spyStar.ctx,
    width: 148,
    height: 114,
    dpr: 2,
    elapsedSec: 0.65 * AMBIENT_LOOP_PERIOD_SEC,
    spec: nightClear,
    level: 0,
    reducedMotion: false,
    bank,
  });
  assert.equal(spyStar.draws.length, 1);

  // Thunderstorm flash area stays <= 25% of frame
  const stormSpec = getAmbientSpec('thunderstorms', false, makeScene({ isDay: false }));
  const spyFlash = createSpyCtx();
  renderAmbientOverlays({
    ctx: spyFlash.ctx,
    width: 148,
    height: 114,
    dpr: 2,
    elapsedSec: 4.5,
    spec: stormSpec,
    level: 0,
    reducedMotion: false,
    bank,
  });
  const flashDraw = spyFlash.draws[spyFlash.draws.length - 1];
  const areaFrac = (flashDraw.dw * flashDraw.dh) / (148 * 114);
  assert.ok(areaFrac <= 0.25 + 1e-6, `Storm flash area ${areaFrac} > 0.25`);

  // L1 drops minLevel >= 1 layers (e.g. birds in clear day)
  const clearDay = getAmbientSpec('clear', true, makeScene({ isDay: true }));
  assert.equal(filterActiveLayersForLevel(clearDay, 0).length, 2);
  assert.deepEqual(
    filterActiveLayersForLevel(clearDay, 1).map((l) => l.kind),
    ['cloudShadow']
  );
});

test('ambientGovernor enforces 2s downgrade, 30s upgrade hysteresis, 10s cooldown, sessionStorage, forced L3, and pause isolation', () => {
  let nowMs = 0;
  const storage = makeMemoryStorage();
  const gov = createAmbientGovernor({
    now: () => nowMs,
    storage,
    reducedMotion: false,
    saveData: false,
  });

  assert.equal(gov.getState().effectiveLevel, 0);

  // High frame time (>22ms) for 1.5s does NOT downgrade yet
  for (let i = 0; i < 30; i++) {
    nowMs += 50;
    gov.recordFrame(AMBIENT_P95_DOWNGRADE_MS + 6, nowMs);
  }
  assert.equal(gov.getState().effectiveLevel, 0);

  // Sustaining past 2000ms downgrades L0 -> L1 and persists to sessionStorage
  nowMs += AMBIENT_DOWNGRADE_SUSTAIN_MS;
  gov.recordFrame(AMBIENT_P95_DOWNGRADE_MS + 6, nowMs);
  assert.equal(gov.getState().effectiveLevel, 1);
  assert.equal(storage.getItem(AMBIENT_SESSION_STORAGE_KEY), '1');

  // Within 10s cooldown, even sustained heavy frames cannot downgrade again
  const firstTransitionMs = nowMs;
  for (let i = 0; i < 40; i++) {
    nowMs += 200; // +8000ms total (< 10s cooldown)
    gov.recordFrame(35, nowMs);
  }
  assert.equal(gov.getState().effectiveLevel, 1);

  // Once >10s cooldown AND >2s sustain pass, downgrades L1 -> L2 (15 fps cap)
  nowMs = firstTransitionMs + AMBIENT_TRANSITION_COOLDOWN_MS + AMBIENT_DOWNGRADE_SUSTAIN_MS + 500;
  gov.recordFrame(35, nowMs);
  assert.equal(gov.getState().effectiveLevel, 2);
  assert.equal(gov.getState().maxFps, 15);

  // Fast frames (<22ms) for 25s (< 30s) must NOT upgrade yet
  const recoveryStart = nowMs + 1000;
  nowMs = recoveryStart;
  gov.recordFrame(6, nowMs);
  nowMs = recoveryStart + 25_000;
  gov.recordFrame(6, nowMs);
  assert.equal(gov.getState().effectiveLevel, 2);

  // Past 30s stable upgrades L2 -> L1
  nowMs = recoveryStart + AMBIENT_UPGRADE_STABLE_MS + 100;
  gov.recordFrame(6, nowMs);
  assert.equal(gov.getState().effectiveLevel, 1);
  assert.equal(gov.getState().maxFps, 30);

  // New instance initialized from sessionStorage restores L1
  const restored = createAmbientGovernor({ now: () => nowMs, storage });
  assert.equal(restored.getState().effectiveLevel, 1);

  // Pausing (hidden / offscreen) does NOT change level to L3
  restored.setEnvironmentalFlags({ paused: true });
  assert.equal(restored.getState().paused, true);
  assert.equal(restored.getState().effectiveLevel, 1);
  restored.setEnvironmentalFlags({ paused: false });

  // reducedMotion and saveData both force L3 without erasing learnedLevel
  restored.setEnvironmentalFlags({ reducedMotion: true });
  assert.equal(restored.getState().effectiveLevel, 3);
  assert.equal(restored.getState().isStaticOnly, true);
  assert.equal(restored.getState().maxFps, 0);
  restored.setEnvironmentalFlags({ reducedMotion: false, saveData: true });
  assert.equal(restored.getState().effectiveLevel, 3);
  restored.setEnvironmentalFlags({ saveData: false });
  assert.equal(restored.getState().effectiveLevel, 1);
});

test('ambient sprite cache enforces <= 2 MB byte budget, re-inserts on hit, and zeroes evicted canvases', () => {
  const bank = makeFakeSpriteBank(2);

  // Verify every sprite tile in bank is <= 64x64 CSS px and single-scene total is <= 2 MB
  for (const sheet of Object.values(bank)) {
    assert.ok(
      sheet.tileWidthCss <= AMBIENT_MAX_SPRITE_CSS_PX &&
        sheet.tileHeightCss <= AMBIENT_MAX_SPRITE_CSS_PX,
      `${sheet.key} exceeds 64x64 CSS px`
    );
  }
  const fullBankBytes = estimateAmbientBankBytes(bank);
  assert.ok(
    fullBankBytes <= AMBIENT_SPRITE_BUDGET_BYTES,
    `Single-scene sprite bytes ${fullBankBytes} exceeds 2 MB`
  );

  // Check required sprite keys for all conditions remain tiny
  for (const condition of ALL_WATERCOLOR_CONDITIONS) {
    const spec = getAmbientSpec(condition, true, makeScene());
    const keys = getRequiredSpriteKeys(condition, spec.layers, Boolean(spec.flash));
    assert.ok(keys.length >= 1 && keys.length <= 3);
  }

  // Test LRU eviction & zeroing (width = height = 0) past 2 MB budget
  const evicted: string[] = [];
  const store = createAmbientSpriteLruStore(AMBIENT_SPRITE_BUDGET_BYTES, (e) => {
    evicted.push(e.cacheKey);
  });

  const makeHeavyEntry = (key: string) => ({
    cacheKey: key,
    condition: 'clear' as WatercolorCondition,
    paperTone: 'day' as const,
    dpr: 2,
    bytes: 0,
    bank: {
      // 600 x 400 x 4 = 960,000 bytes (~0.92 MB) each
      parallaxClouds: {
        key: 'parallaxClouds' as const,
        canvas: { width: 600, height: 400 } as unknown as HTMLCanvasElement,
        tileWidthCss: 64,
        tileHeightCss: 38,
        frameCount: 1,
        dpr: 2,
        bytes: 960_000,
      },
    },
  });

  const e1 = makeHeavyEntry('scene1');
  const e2 = makeHeavyEntry('scene2');
  const e3 = makeHeavyEntry('scene3');
  store.set('scene1', e1);
  store.set('scene2', e2);
  // Touch e1 so e2 becomes oldest
  assert.equal(store.get('scene1'), e1);

  // Adding e3 triggers 2.88M > 2.09M eviction of oldest ('scene2')
  store.set('scene3', e3);
  assert.deepEqual(store.keys(), ['scene1', 'scene3']);
  assert.deepEqual(evicted, ['scene2']);
  assert.equal(e2.bank.parallaxClouds!.canvas.width, 0);
  assert.equal(e2.bank.parallaxClouds!.canvas.height, 0);
  assert.ok(store.stats().bytes <= AMBIENT_SPRITE_BUDGET_BYTES);
});

test('AmbientFrame and WatercolorSkyStage follow single-ticker, no-rAF, and <640px static-banner contracts', () => {
  const rootDir = path.resolve(process.cwd());
  for (const file of [
    'src/components/AmbientFrame.tsx',
    'src/components/WatercolorCanvasWidgets.tsx',
    'src/components/WatercolorSkyStage.tsx',
  ]) {
    const src = fs.readFileSync(path.join(rootDir, file), 'utf8');
    assert.doesNotMatch(src, /requestAnimationFrame/, `${file} must not create rAF loops`);
    assert.match(src, /if \(canvas\.width !== targetW\)/, `${file} must guard canvas.width`);
  }

  const skyStageSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/WatercolorSkyStage.tsx'),
    'utf8'
  );
  assert.match(skyStageSrc, /max-width:\s*639px/);
  assert.match(skyStageSrc, /AMBIENT_STATIC_ELAPSED_SEC/);
  assert.match(skyStageSrc, /FLAGS\.ambientV2/);
});
