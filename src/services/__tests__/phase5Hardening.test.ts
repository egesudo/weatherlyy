import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  isArtBoundaryKilled,
  recordArtBoundaryFailure,
  resetArtErrorCircuitBreaker,
} from '../../components/ArtErrorBoundary';
import {
  FLAGS,
  KILL_SWITCH_STORAGE_KEY,
  parseFlagsFromSearch,
  readFlagKillSwitch,
} from '../../config/flags';
import {
  DATA_STALE_HIDE_HOURS,
  DATA_STALE_HIDE_MS,
  isWeatherDataOlderThanStaleLimit,
} from '../weatherApi';
import { safeRun, safeRunAsync, safeRunWithFallback } from '../../utils/safeRun';
import { evaluateAssetBudget } from '../../../scripts/check-size.mjs';

test('safeRun helpers catch thrown errors, return safe fallbacks, and invoke onError', () => {
  const captured: unknown[] = [];

  assert.equal(
    safeRun(() => 42, (err) => captured.push(err)),
    42
  );
  assert.equal(captured.length, 0);

  const boom = new Error('canvas draw failed');
  assert.equal(
    safeRun(() => {
      throw boom;
    }, (err) => {
      captured.push(err);
    }),
    undefined
  );
  assert.deepEqual(captured, [boom]);

  const fallbackErrors: unknown[] = [];
  assert.equal(
    safeRunWithFallback(
      () => {
        throw new Error('fallback test');
      },
      'yedek',
      (err) => {
        fallbackErrors.push(err);
      }
    ),
    'yedek'
  );
  assert.equal(fallbackErrors.length, 1);
});

test('safeRunAsync catches rejected promises cleanly', async () => {
  const errors: unknown[] = [];
  const ok = await safeRunAsync(async () => 'tamam', (e) => {
    errors.push(e);
  });
  assert.equal(ok, 'tamam');

  const failed = await safeRunAsync(
    async () => {
      throw new Error('async boom');
    },
    (e) => {
      errors.push(e);
    }
  );
  assert.equal(failed, undefined);
  assert.equal(errors.length, 1);
});

test('FLAGS supports negative URL overrides, localStorage kill switch, and remains frozen/safe', () => {
  assert.equal(Object.isFrozen(FLAGS), true);

  // Negative token in query string disables the flag cleanly
  const negQuery = parseFlagsFromSearch('?flags=themeV2,ambientV2,-ambientV2,-artV2');
  assert.deepEqual(negQuery, {
    themeV2: true,
    ambientV2: false,
    scrubV2: true,
    artV2: false,
  });
  assert.equal(Object.isFrozen(negQuery), true);

  // Persistent kill switch in localStorage forces flags off even if query turns them on
  const storageMap = new Map<string, string>([
    [KILL_SWITCH_STORAGE_KEY, 'ambientV2, scrubV2'],
  ]);
  const mockStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
  };
  const killRaw = readFlagKillSwitch(mockStorage);
  assert.equal(killRaw, 'ambientV2, scrubV2');

  const withKillSwitch = parseFlagsFromSearch(
    '?flags=themeV2,ambientV2,scrubV2,artV2',
    killRaw
  );
  assert.deepEqual(withKillSwitch, {
    themeV2: true,
    ambientV2: false,
    scrubV2: false,
    artV2: true,
  });

  // Malformed storage / throwing getItem falls back cleanly without throwing
  const brokenStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
  };
  assert.equal(readFlagKillSwitch(brokenStorage), null);
  const safeFromThrow = parseFlagsFromSearch('?flags=-artV2,%%invalid', null);
  assert.equal(safeFromThrow.artV2, false);
});

test('isWeatherDataOlderThanStaleLimit enforces 3-hour hiding threshold cleanly', () => {
  assert.equal(DATA_STALE_HIDE_HOURS, 3);
  assert.equal(DATA_STALE_HIDE_MS, 3 * 60 * 60 * 1000);

  const now = 1_700_000_000_000;
  assert.equal(isWeatherDataOlderThanStaleLimit(now - DATA_STALE_HIDE_MS + 1000, now), false);
  assert.equal(isWeatherDataOlderThanStaleLimit(now - DATA_STALE_HIDE_MS, now), false);
  assert.equal(isWeatherDataOlderThanStaleLimit(now - DATA_STALE_HIDE_MS - 1000, now), true);
  assert.equal(isWeatherDataOlderThanStaleLimit(Number.NaN, now), false);
  assert.equal(isWeatherDataOlderThanStaleLimit(0, now), false);
});

test('ArtErrorBoundary circuit breaker kills after 2 failures within 60s and allows recovery outside window', () => {
  resetArtErrorCircuitBreaker();

  // Failure 1 at t=1000 -> not killed yet
  assert.equal(recordArtBoundaryFailure('sky-stage', 1000), false);
  assert.equal(isArtBoundaryKilled('sky-stage'), false);

  // Failure 2 at t=62000 (> 60s window) -> old entry pruned, still not killed
  assert.equal(recordArtBoundaryFailure('sky-stage', 62_000), false);
  assert.equal(isArtBoundaryKilled('sky-stage'), false);

  // Failure 3 at t=90000 (within 60s of t=62000) -> circuit killed
  assert.equal(recordArtBoundaryFailure('sky-stage', 90_000), true);
  assert.equal(isArtBoundaryKilled('sky-stage'), true);

  resetArtErrorCircuitBreaker();
  assert.equal(isArtBoundaryKilled('sky-stage'), false);
});

test('check-size evaluateAssetBudget enforces maxJsKB, maxJsGzipKB, and maxCssKB thresholds', () => {
  const budget = { maxJsKB: 550, maxJsGzipKB: 180, maxCssKB: 65 };

  const ok = evaluateAssetBudget({ jsKB: 512.4, jsGzipKB: 162.1, cssKB: 58.3 }, budget);
  assert.equal(ok.ok, true);
  assert.equal(ok.failures.length, 0);

  const fail = evaluateAssetBudget({ jsKB: 610.5, jsGzipKB: 195.2, cssKB: 72.0 }, budget);
  assert.equal(fail.ok, false);
  assert.equal(fail.failures.length, 3);
  assert.match(fail.failures[0], /maxJsKB/);
  assert.match(fail.failures[1], /maxJsGzipKB/);
  assert.match(fail.failures[2], /maxCssKB/);
});

test('Phase 5 wiring contracts: ArtErrorBoundary wrappers, lazy chunks, prompt SW, and 3h data gating', () => {
  const root = process.cwd();

  const viteCfg = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  assert.match(viteCfg, /registerType:\s*'prompt'/);
  assert.match(viteCfg, /\*\*\/\*\.\{js,css,html,ico,png,svg,woff,woff2\}/);

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /aria-live="polite"/);
  assert.match(appSrc, /hideTimeRelativeCues=\{isVeryStaleData\}/);
  assert.match(appSrc, /ArtErrorBoundary/);
  assert.match(appSrc, /UpdateNotice/);
  assert.match(appSrc, /lazy\(loadIconDebugGrid\)/);
  assert.doesNotMatch(appSrc, /DiagnosticLogDrawer/);
  assert.doesNotMatch(appSrc, /Open-Meteo tahmin verileri/);
  assert.doesNotMatch(appSrc, /Simge &amp; renk ızgarası/);
  assert.match(appSrc, /lazy\(loadVerificationInspectorModal\)/);
  assert.match(appSrc, /lazy\(loadCitySearchOverlay\)/);
  assert.match(appSrc, /lazy\(loadLocationPermissionSheet\)/);

  for (const artFile of [
    'src/components/WatercolorSkyStage.tsx',
    'src/components/WatercolorCanvasWidgets.tsx',
    'src/components/PaperTextureLayer.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, artFile), 'utf8');
    assert.match(src, /ArtErrorBoundary/, `${artFile} must wrap canvas/SVG art in ArtErrorBoundary`);
  }

  const paperSrc = fs.readFileSync(path.join(root, 'src/components/PaperTextureLayer.tsx'), 'utf8');
  assert.match(paperSrc, /animate-wash-drift/);
  assert.match(paperSrc, /resolveConditionWashColor/);

  const cssSrc = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  assert.match(cssSrc, /\.watercolor-icon-transition/);
  assert.match(cssSrc, /\.animate-condition-settle/);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
});

test('mistSprite and sibling dynamic sprites maintain >= 2px transparent edge margin across scene widths', async () => {
  const {
    SPRITE_SAFE_MARGIN_PX,
    createSeededRng,
    getMistSpriteDimensions,
    inspectCanvasBorderAlpha,
    makeEllipsePolygon,
    subdividePolygon,
  } = await import('../../watercolor/watercolorEngine');

  assert.equal(SPRITE_SAFE_MARGIN_PX, 2);

  const checkBlobWithinSafeMargin = (
    label: string,
    w: number,
    h: number,
    rx: number,
    ry: number,
    roughness: number,
    subdivisions: number,
    seedBase: number
  ) => {
    const maxGlazeShift = 0.9;
    const strokeHalfWidth = 0.65;
    for (let s = 0; s < 40; s++) {
      const rng = createSeededRng(seedBase + s * 17);
      const base = makeEllipsePolygon(w / 2, h / 2, rx, ry, 10, rng, 0.16);
      const poly = subdividePolygon(base, subdivisions, roughness, createSeededRng(seedBase + s * 31));
      for (const pt of poly) {
        assert.ok(
          pt.x - maxGlazeShift - strokeHalfWidth >= SPRITE_SAFE_MARGIN_PX,
          `${label} left margin exceeded (${pt.x} in w=${w})`
        );
        assert.ok(
          pt.x + maxGlazeShift + strokeHalfWidth <= w - SPRITE_SAFE_MARGIN_PX,
          `${label} right margin exceeded (${pt.x} in w=${w})`
        );
        assert.ok(
          pt.y - maxGlazeShift - strokeHalfWidth >= SPRITE_SAFE_MARGIN_PX,
          `${label} top margin exceeded (${pt.y} in h=${h})`
        );
        assert.ok(
          pt.y + maxGlazeShift + strokeHalfWidth <= h - SPRITE_SAFE_MARGIN_PX,
          `${label} bottom margin exceeded (${pt.y} in h=${h})`
        );
      }
    }
  };

  for (const variant of ['hero', 'horizon'] as const) {
    for (const width of variant === 'hero' ? [120, 148] : [280, 360, 640, 900]) {
      const { width: mw, height: mh } = getMistSpriteDimensions(width, variant);
      checkBlobWithinSafeMargin(
        `mistSprite:${variant}:${width}`,
        mw,
        mh,
        mw * 0.28,
        mh * 0.18,
        0.1,
        2,
        991
      );
    }
  }

  checkBlobWithinSafeMargin('lightningSprite', 150, 84, 150 * 0.3, 84 * 0.24, 0.2, 2, 712);
  checkBlobWithinSafeMargin('leafSprite', 16, 12, 3.2, 1.4, 0.16, 2, 315);
  checkBlobWithinSafeMargin('sunGlowSprite:hero', 84, 84, 84 * 0.2 * 1.55, 84 * 0.2 * 1.55 * 0.96, 0.18, 2, 411);
  checkBlobWithinSafeMargin('sunGlowSprite:horizon', 160, 160, 160 * 0.2 * 1.55, 160 * 0.2 * 1.55 * 0.96, 0.18, 2, 411);

  // Full perimeter inspection catches bottom-right opaque pixel like mistSprite (184,47)
  const w = 185;
  const h = 48;
  const rgba = new Uint8ClampedArray(w * h * 4);
  rgba[((h - 1) * w + (w - 1)) * 4 + 3] = 12;
  const dirtyCanvas = {
    width: w,
    height: h,
    getContext: () => ({
      getImageData: () => ({ data: rgba }),
    }),
  } as unknown as HTMLCanvasElement;
  const res = inspectCanvasBorderAlpha(dirtyCanvas);
  assert.equal(res.ok, false);
  assert.deepEqual(res.firstViolation, { x: 184, y: 47, alpha: 12 });
});
