import { logDiagnostic } from '../../services/geolocationService';
import { SceneState, TimeOfDayTone } from '../../types/weather';
import { safeRun } from '../../utils/safeRun';
import { resolveScenePalette } from '../oklab';
import { paintQueue, PaintPriority } from '../paintQueue';
import {
  assertCanvasCornersTransparent,
  createSeededRng,
  drawBrokenPencilPath,
  hashString,
  makeEllipsePolygon,
  paintOrganicBlob,
  paintWatercolorWash,
  Point2D,
  registerLiveCanvas,
  releaseCanvasMemory,
  subdividePolygon,
  traceClosedPath,
} from '../watercolorEngine';
import {
  WATERCOLOR_PALETTE as P,
  WatercolorCondition,
} from '../watercolorTypes';
import { AmbientLayerKind, AmbientLevel } from './ambientSpec';

export const AMBIENT_MAX_SPRITE_CSS_PX = 64;
export const AMBIENT_SPRITE_BUDGET_BYTES = 2 * 1024 * 1024; // 2 MB cap per scene / LRU cache
export const RIPPLE_FRAME_COUNT = 6;
export const BIRD_FRAME_COUNT = 2;

export type AmbientSpriteKey =
  | AmbientLayerKind
  | 'slantedRain'
  | 'flashWash';

export interface AmbientSpriteSheet {
  key: AmbientSpriteKey;
  canvas: HTMLCanvasElement;
  tileWidthCss: number;
  tileHeightCss: number;
  frameCount: number;
  dpr: number;
  bytes: number;
}

export type AmbientSpriteBank = Partial<Record<AmbientSpriteKey, AmbientSpriteSheet>>;

export interface AmbientSceneCacheEntry {
  cacheKey: string;
  condition: WatercolorCondition;
  paperTone: TimeOfDayTone;
  dpr: number;
  bank: AmbientSpriteBank;
  bytes: number;
}

export interface AmbientTelemetrySnapshot {
  enabled: boolean;
  level: AmbientLevel;
  lastFrameMs: number;
  p95FrameMs: number;
  spriteBytes: number;
  spriteMb: number;
  budgetMb: number;
  entries: number;
  activeLayers: AmbientLayerKind[];
}

let telemetrySnapshot: AmbientTelemetrySnapshot = {
  enabled: false,
  level: 0,
  lastFrameMs: 0,
  p95FrameMs: 0,
  spriteBytes: 0,
  spriteMb: 0,
  budgetMb: Number((AMBIENT_SPRITE_BUDGET_BYTES / (1024 * 1024)).toFixed(2)),
  entries: 0,
  activeLayers: [],
};

export function reportAmbientTelemetry(
  next: Partial<AmbientTelemetrySnapshot>
): void {
  telemetrySnapshot = {
    ...telemetrySnapshot,
    ...next,
  };
}

export function getAmbientTelemetrySnapshot(): AmbientTelemetrySnapshot {
  const stats = ambientCache.stats();
  return {
    ...telemetrySnapshot,
    spriteBytes: stats.bytes,
    spriteMb: stats.mb,
    entries: stats.entries,
  };
}

export function estimateAmbientCanvasBytes(
  canvas: { width: number; height: number } | null | undefined
): number {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return 0;
  return canvas.width * canvas.height * 4;
}

export function estimateAmbientBankBytes(bank: AmbientSpriteBank): number {
  let total = 0;
  for (const sheet of Object.values(bank)) {
    if (sheet && sheet.canvas && sheet.canvas.width > 0 && sheet.canvas.height > 0) {
      total += estimateAmbientCanvasBytes(sheet.canvas);
    }
  }
  return total;
}

export function releaseAmbientBankMemory(bank: AmbientSpriteBank): void {
  for (const sheet of Object.values(bank)) {
    if (sheet?.canvas) {
      releaseCanvasMemory(sheet.canvas);
      sheet.bytes = 0;
    }
  }
}

export function createAmbientSpriteLruStore(
  budgetBytes = AMBIENT_SPRITE_BUDGET_BYTES,
  onEvict?: (entry: AmbientSceneCacheEntry) => void
) {
  const map = new Map<string, AmbientSceneCacheEntry>();
  let totalBytes = 0;

  function recomputeEntryBytes(entry: AmbientSceneCacheEntry): number {
    const nextBytes = estimateAmbientBankBytes(entry.bank);
    totalBytes += nextBytes - entry.bytes;
    entry.bytes = nextBytes;
    return nextBytes;
  }

  function evictOldestIfNeeded(protectKey?: string): void {
    if (totalBytes <= budgetBytes) return;
    for (const key of Array.from(map.keys())) {
      if (totalBytes <= budgetBytes) break;
      if (key === protectKey && map.size === 1) break;
      if (key === protectKey) continue;
      const entry = map.get(key);
      if (!entry) continue;
      map.delete(key);
      totalBytes = Math.max(0, totalBytes - entry.bytes);
      releaseAmbientBankMemory(entry.bank);
      onEvict?.(entry);
    }
  }

  function get(key: string): AmbientSceneCacheEntry | undefined {
    const entry = map.get(key);
    if (!entry) return undefined;
    map.delete(key);
    map.set(key, entry);
    return entry;
  }

  function set(key: string, entry: AmbientSceneCacheEntry): void {
    const prev = map.get(key);
    if (prev) {
      map.delete(key);
      totalBytes = Math.max(0, totalBytes - prev.bytes);
      if (prev !== entry) {
        releaseAmbientBankMemory(prev.bank);
        onEvict?.(prev);
      }
    }
    entry.bytes = estimateAmbientBankBytes(entry.bank);
    totalBytes += entry.bytes;
    map.set(key, entry);
    evictOldestIfNeeded(key);
  }

  function refreshBytes(key: string): void {
    const entry = map.get(key);
    if (!entry) return;
    recomputeEntryBytes(entry);
    evictOldestIfNeeded(key);
  }

  function keys(): string[] {
    return Array.from(map.keys());
  }

  function stats() {
    return {
      entries: map.size,
      bytes: totalBytes,
      mb: totalBytes / (1024 * 1024),
      budgetBytes,
    };
  }

  function clear(): void {
    for (const entry of map.values()) {
      releaseAmbientBankMemory(entry.bank);
      onEvict?.(entry);
    }
    map.clear();
    totalBytes = 0;
  }

  return {
    get,
    set,
    refreshBytes,
    keys,
    stats,
    clear,
  };
}

const ambientCache = createAmbientSpriteLruStore(AMBIENT_SPRITE_BUDGET_BYTES);

export function getAmbientSpriteCacheStats() {
  return ambientCache.stats();
}

export function buildAmbientSceneCacheKey(
  condition: WatercolorCondition,
  paperTone: TimeOfDayTone,
  dpr: number
): string {
  const safeDpr = Math.max(1, Math.min(2, Number.isFinite(dpr) ? dpr : 1));
  return `ambient:${condition}:${paperTone}:dpr${safeDpr.toFixed(2)}`;
}

function createSheetCanvas(
  tileWidthCss: number,
  tileHeightCss: number,
  frameCount: number,
  dpr: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; clampedW: number; clampedH: number } | null {
  if (typeof document === 'undefined') return null;
  const clampedW = Math.max(8, Math.min(AMBIENT_MAX_SPRITE_CSS_PX, Math.round(tileWidthCss)));
  const clampedH = Math.max(8, Math.min(AMBIENT_MAX_SPRITE_CSS_PX, Math.round(tileHeightCss)));
  const safeFrames = Math.max(1, Math.round(frameCount));
  const safeDpr = Math.max(1, Math.min(2, dpr));

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(clampedW * safeFrames * safeDpr);
  canvas.height = Math.round(clampedH * safeDpr);
  registerLiveCanvas(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    releaseCanvasMemory(canvas);
    return null;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx, clampedW, clampedH };
}

function finalizeSheet(
  key: AmbientSpriteKey,
  canvas: HTMLCanvasElement,
  tileWidthCss: number,
  tileHeightCss: number,
  frameCount: number,
  dpr: number
): AmbientSpriteSheet {
  assertCanvasCornersTransparent(canvas, `ambient:${key}`);
  return {
    key,
    canvas,
    tileWidthCss,
    tileHeightCss,
    frameCount,
    dpr,
    bytes: estimateAmbientCanvasBytes(canvas),
  };
}

function paintRipplesSheet(
  seed: number,
  tone: TimeOfDayTone,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 48;
  const tileH = 34;
  const created = createSheetCanvas(tileW, tileH, RIPPLE_FRAME_COUNT, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;
  const isNight = tone === 'night';
  const washColor = isNight ? P.skyMid : P.skyLight;
  const rimColor = isNight ? P.slateMid : P.skyDeep;

  for (let f = 0; f < RIPPLE_FRAME_COUNT; f++) {
    const progress = (f + 0.5) / RIPPLE_FRAME_COUNT;
    const rx = 5 + progress * (clampedW * 0.36);
    const ry = 2.6 + progress * (clampedH * 0.28);
    const fade = Math.sin(progress * Math.PI);
    const frameSeed = seed + f * 31;
    const rng = createSeededRng(frameSeed);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.translate(f * clampedW, 0);
    // Clip to safe inner box so 2px sheet margin stays transparent
    ctx.beginPath();
    ctx.rect(2, 2, clampedW - 4, clampedH - 4);
    ctx.clip();

    const outerPoly = makeEllipsePolygon(clampedW * 0.5, clampedH * 0.5, rx, ry, 12, rng, 0.14);
    const roughOuter = subdividePolygon(outerPoly, 2, 0.24, rng);
    traceClosedPath(ctx, roughOuter);
    ctx.globalAlpha = 0.26 * fade;
    ctx.fillStyle = washColor;
    ctx.fill();

    // Darker drying rim
    traceClosedPath(ctx, roughOuter);
    ctx.globalAlpha = 0.42 * fade;
    ctx.strokeStyle = rimColor;
    ctx.lineWidth = 1.05;
    ctx.stroke();

    // Secondary inner ring after frame 1
    if (f >= 1) {
      const innerScale = 0.58;
      const innerPoly = roughOuter.map((pt) => ({
        x: clampedW * 0.5 + (pt.x - clampedW * 0.5) * innerScale,
        y: clampedH * 0.5 + (pt.y - clampedH * 0.5) * innerScale,
      }));
      traceClosedPath(ctx, innerPoly);
      ctx.globalAlpha = 0.24 * fade;
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }

    // Tile >= 48px wide: add loose faint pencil ripple shimmer
    if (f <= 3) {
      drawBrokenPencilPath(ctx, roughOuter.slice(1, 7), frameSeed + 7, {
        color: isNight ? P.slateLight : P.inkPencil,
        width: 0.65,
        alpha: 0.26 * fade,
        breakProb: 0.32,
      });
    }

    ctx.restore();
  }

  return finalizeSheet('ripples', canvas, clampedW, clampedH, RIPPLE_FRAME_COUNT, dpr);
}

function paintBirdsSheet(
  seed: number,
  tone: TimeOfDayTone,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 40;
  const tileH = 28;
  const created = createSheetCanvas(tileW, tileH, BIRD_FRAME_COUNT, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;
  const fillCol = tone === 'twilight' ? P.inkWalnut : P.inkUmber;
  const rimCol = P.slateDeep;

  for (let f = 0; f < BIRD_FRAME_COUNT; f++) {
    const frameSeed = seed + f * 47;
    const rng = createSeededRng(frameSeed);
    const cx = clampedW * 0.5;
    const cy = clampedH * 0.54;
    const wingLift = f === 0 ? -7.5 : 5.2;

    // Organic curved wing gull silhouette polygon (no sharp straight lines)
    const poly: Point2D[] = [
      { x: cx - 12, y: cy + wingLift * 0.9 },
      { x: cx - 6, y: cy + wingLift * 0.55 - 2.2 },
      { x: cx, y: cy - 1.8 },
      { x: cx + 6, y: cy + wingLift * 0.55 - 2.2 },
      { x: cx + 12, y: cy + wingLift * 0.9 },
      { x: cx + 5.5, y: cy + wingLift * 0.45 + 1.4 },
      { x: cx, y: cy + 2.2 },
      { x: cx - 5.5, y: cy + wingLift * 0.45 + 1.4 },
    ];

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.translate(f * clampedW, 0);
    ctx.beginPath();
    ctx.rect(2, 2, clampedW - 4, clampedH - 4);
    ctx.clip();

    const wobbly = subdividePolygon(poly, 2, 0.18, rng);
    paintWatercolorWash(ctx, wobbly, frameSeed, {
      fill: fillCol,
      edgeColor: rimCol,
      glazes: 2,
      baseAlpha: 0.42,
      edgeAlpha: 0.48,
      edgeWidth: 0.9,
      subdivisions: 1,
      roughness: 0.16,
      innerLift: false,
    });
    ctx.restore();
  }

  return finalizeSheet('birds', canvas, clampedW, clampedH, BIRD_FRAME_COUNT, dpr);
}

function paintCloudShadowSprite(
  seed: number,
  tone: TimeOfDayTone,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 60;
  const tileH = 30;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;
  const fillCol = tone === 'night' ? P.slateDeep : P.slateMid;
  const rimCol = tone === 'night' ? P.inkUmber : P.slateDeep;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  paintOrganicBlob(ctx, clampedW * 0.5, clampedH * 0.5, 22, 8.5, seed, {
    fill: fillCol,
    edgeColor: rimCol,
    bleedColor: P.inkPencil,
    glazes: 2,
    baseAlpha: 0.2,
    edgeAlpha: 0.24,
    edgeWidth: 0.9,
    subdivisions: 2,
    roughness: 0.28,
  });

  // Width >= 48px: gentle broken pencil contour
  const rng = createSeededRng(seed + 19);
  const rimPts = makeEllipsePolygon(clampedW * 0.5, clampedH * 0.5, 21, 7.5, 8, rng, 0.12);
  drawBrokenPencilPath(ctx, rimPts.slice(0, 5), seed + 23, {
    color: P.inkPencil,
    width: 0.6,
    alpha: 0.2,
    breakProb: 0.35,
  });

  ctx.restore();
  return finalizeSheet('cloudShadow', canvas, clampedW, clampedH, 1, dpr);
}

function paintShootingStarSprite(
  seed: number,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 56;
  const tileH = 26;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  // Soft watercolor tail wash
  const rng = createSeededRng(seed);
  const tailPoly: Point2D[] = [
    { x: 6, y: clampedH * 0.72 },
    { x: 24, y: clampedH * 0.5 },
    { x: clampedW - 10, y: clampedH * 0.28 },
    { x: clampedW - 12, y: clampedH * 0.38 },
    { x: 26, y: clampedH * 0.56 },
  ];
  const wobblyTail = subdividePolygon(tailPoly, 2, 0.2, rng);
  paintWatercolorWash(ctx, wobblyTail, seed + 5, {
    fill: P.butterLight,
    edgeColor: P.butterDeep,
    bleedColor: P.paperIvory,
    glazes: 2,
    baseAlpha: 0.42,
    edgeAlpha: 0.3,
    edgeWidth: 0.8,
    subdivisions: 1,
    roughness: 0.18,
    innerLift: false,
  });

  // Glowing star head
  paintOrganicBlob(ctx, clampedW - 11, clampedH * 0.32, 4.2, 4.2, seed + 13, {
    fill: P.paperIvory,
    edgeColor: P.butterMid,
    glazes: 2,
    baseAlpha: 0.72,
    edgeAlpha: 0.5,
    edgeWidth: 0.9,
    subdivisions: 1,
    roughness: 0.18,
    innerLift: false,
  });

  // >= 48px: subtle graphite motion arc
  drawBrokenPencilPath(
    ctx,
    [
      { x: 10, y: clampedH * 0.68 },
      { x: 26, y: clampedH * 0.5 },
      { x: clampedW - 13, y: clampedH * 0.32 },
    ],
    seed + 31,
    {
      color: P.butterLight,
      width: 0.7,
      alpha: 0.45,
      breakProb: 0.22,
    }
  );

  ctx.restore();
  return finalizeSheet('shootingStar', canvas, clampedW, clampedH, 1, dpr);
}

function paintParallaxCloudSprite(
  seed: number,
  tone: TimeOfDayTone,
  condition: WatercolorCondition,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 64;
  const tileH = 38;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;

  const isStormy = condition === 'overcast' || condition === 'cloudy';
  const fill =
    tone === 'night'
      ? P.slateMid
      : isStormy
        ? P.slateLight
        : P.paperIvory;
  const rim =
    tone === 'night'
      ? P.slateDeep
      : tone === 'twilight'
        ? P.terracottaMid
        : P.slateMid;
  const bleed = tone === 'twilight' ? P.butterLight : P.skyLight;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  paintOrganicBlob(ctx, clampedW * 0.34, clampedH * 0.58, 14, 8.5, seed + 1, {
    fill,
    edgeColor: rim,
    bleedColor: bleed,
    glazes: 2,
    baseAlpha: 0.34,
    edgeAlpha: 0.26,
    edgeWidth: 0.85,
    subdivisions: 2,
    roughness: 0.28,
  });
  paintOrganicBlob(ctx, clampedW * 0.54, clampedH * 0.46, 16, 10.5, seed + 17, {
    fill,
    edgeColor: rim,
    bleedColor: bleed,
    glazes: 2,
    baseAlpha: 0.36,
    edgeAlpha: 0.28,
    edgeWidth: 0.9,
    subdivisions: 2,
    roughness: 0.28,
  });
  paintOrganicBlob(ctx, clampedW * 0.72, clampedH * 0.6, 11.5, 7.5, seed + 33, {
    fill,
    edgeColor: rim,
    glazes: 2,
    baseAlpha: 0.3,
    edgeAlpha: 0.24,
    edgeWidth: 0.8,
    subdivisions: 2,
    roughness: 0.26,
  });

  // >= 48px: broken pencil upper contour
  const rng = createSeededRng(seed + 41);
  const topArc: Point2D[] = [
    { x: 14, y: clampedH * 0.55 },
    { x: 26, y: clampedH * 0.34 },
    { x: 38, y: clampedH * 0.28 },
    { x: 48, y: clampedH * 0.38 },
    { x: 54, y: clampedH * 0.54 },
  ].map((p) => ({ x: p.x + (rng() - 0.5) * 1.5, y: p.y + (rng() - 0.5) * 1.5 }));
  drawBrokenPencilPath(ctx, topArc, seed + 53, {
    color: tone === 'night' ? P.slateLight : P.inkPencil,
    width: 0.75,
    alpha: 0.28,
    breakProb: 0.28,
  });

  ctx.restore();
  return finalizeSheet('parallaxClouds', canvas, clampedW, clampedH, 1, dpr);
}

function paintMistTreesSprite(
  seed: number,
  tone: TimeOfDayTone,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 64;
  const tileH = 28;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;
  const fill = tone === 'night' ? P.slateLight : P.paperIvory;
  const rim = tone === 'night' ? P.slateMid : P.slateLight;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  paintOrganicBlob(ctx, clampedW * 0.5, clampedH * 0.54, 24, 7.5, seed, {
    fill,
    edgeColor: rim,
    bleedColor: P.skyLight,
    glazes: 3,
    baseAlpha: 0.28,
    edgeAlpha: 0.22,
    edgeWidth: 0.85,
    subdivisions: 2,
    roughness: 0.34,
  });

  // >= 48px: subtle wobbly pencil drift stroke
  drawBrokenPencilPath(
    ctx,
    [
      { x: 10, y: clampedH * 0.56 },
      { x: 26, y: clampedH * 0.48 },
      { x: 42, y: clampedH * 0.55 },
      { x: 54, y: clampedH * 0.49 },
    ],
    seed + 19,
    { color: P.inkPencil, width: 0.65, alpha: 0.22, breakProb: 0.35 }
  );

  ctx.restore();
  return finalizeSheet('mistTrees', canvas, clampedW, clampedH, 1, dpr);
}

function paintDripsSprite(
  seed: number,
  tone: TimeOfDayTone,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 16;
  const tileH = 28;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;
  const rng = createSeededRng(seed);
  const fill = tone === 'night' ? P.skyMid : P.skyDeep;
  const rim = tone === 'night' ? P.slateLight : P.slateDeep;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  const dropPoly: Point2D[] = [
    { x: clampedW * 0.5, y: 4.5 },
    { x: clampedW * 0.66, y: clampedH * 0.56 },
    { x: clampedW * 0.5, y: clampedH - 4.5 },
    { x: clampedW * 0.34, y: clampedH * 0.56 },
  ];
  paintWatercolorWash(ctx, subdividePolygon(dropPoly, 1, 0.16, rng), seed, {
    fill,
    edgeColor: rim,
    glazes: 2,
    baseAlpha: 0.38,
    edgeAlpha: 0.42,
    edgeWidth: 0.75,
    subdivisions: 1,
    roughness: 0.16,
    innerLift: false,
  });

  ctx.restore();
  return finalizeSheet('drips', canvas, clampedW, clampedH, 1, dpr);
}

function paintSlantedRainSprite(
  seed: number,
  tone: TimeOfDayTone,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 24;
  const tileH = 52;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;
  const rng = createSeededRng(seed);
  const fill = tone === 'night' ? P.skyLight : P.skyDeep;
  const rim = P.slateDeep;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  const streakPoly: Point2D[] = [
    { x: clampedW * 0.5, y: 5 },
    { x: clampedW * 0.58, y: clampedH * 0.5 },
    { x: clampedW * 0.5, y: clampedH - 5 },
    { x: clampedW * 0.42, y: clampedH * 0.5 },
  ];
  paintWatercolorWash(ctx, subdividePolygon(streakPoly, 2, 0.18, rng), seed, {
    fill,
    edgeColor: rim,
    glazes: 2,
    baseAlpha: 0.34,
    edgeAlpha: 0.42,
    edgeWidth: 0.7,
    subdivisions: 1,
    roughness: 0.14,
    innerLift: false,
  });

  // >= 48px tall: broken pencil hairline inside streak
  drawBrokenPencilPath(
    ctx,
    [
      { x: clampedW * 0.5, y: 7 },
      { x: clampedW * 0.5, y: clampedH - 7 },
    ],
    seed + 11,
    {
      color: tone === 'night' ? P.slateLight : P.slateDeep,
      width: 0.6,
      alpha: 0.35,
      breakProb: 0.25,
    }
  );

  ctx.restore();
  return finalizeSheet('slantedRain', canvas, clampedW, clampedH, 1, dpr);
}

function paintSnowFlakeSprite(
  key: 'snowFar' | 'snowNear',
  seed: number,
  tone: TimeOfDayTone,
  dpr: number
): AmbientSpriteSheet | null {
  const size = key === 'snowFar' ? 14 : 22;
  const created = createSheetCanvas(size, size, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;
  const radius = key === 'snowFar' ? 3.2 : 5.4;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  paintOrganicBlob(ctx, clampedW * 0.5, clampedH * 0.5, radius, radius * 0.92, seed, {
    fill: P.paperIvory,
    edgeColor: tone === 'night' ? P.skyMid : P.slateMid,
    bleedColor: P.skyLight,
    glazes: 2,
    baseAlpha: key === 'snowFar' ? 0.52 : 0.68,
    edgeAlpha: key === 'snowFar' ? 0.32 : 0.46,
    edgeWidth: 0.75,
    subdivisions: 2,
    roughness: 0.28,
    innerLift: false,
  });

  ctx.restore();
  return finalizeSheet(key, canvas, clampedW, clampedH, 1, dpr);
}

function paintStormPulseSprite(
  seed: number,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 64;
  const tileH = 44;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  paintOrganicBlob(ctx, clampedW * 0.5, clampedH * 0.52, 23, 13, seed, {
    fill: P.slateDeep,
    edgeColor: P.inkUmber,
    bleedColor: P.skyDeep,
    glazes: 3,
    baseAlpha: 0.34,
    edgeAlpha: 0.32,
    edgeWidth: 0.95,
    subdivisions: 2,
    roughness: 0.3,
  });

  drawBrokenPencilPath(
    ctx,
    [
      { x: 12, y: clampedH * 0.46 },
      { x: 28, y: clampedH * 0.3 },
      { x: 48, y: clampedH * 0.38 },
    ],
    seed + 29,
    { color: P.inkUmber, width: 0.75, alpha: 0.25, breakProb: 0.3 }
  );

  ctx.restore();
  return finalizeSheet('stormPulse', canvas, clampedW, clampedH, 1, dpr);
}

function paintFlashWashSprite(
  seed: number,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 64;
  const tileH = 44;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  paintOrganicBlob(ctx, clampedW * 0.5, clampedH * 0.5, 22, 13, seed, {
    fill: P.butterLight,
    edgeColor: P.skyLight,
    bleedColor: P.paperIvory,
    glazes: 2,
    baseAlpha: 0.48,
    edgeAlpha: 0.28,
    edgeWidth: 0.9,
    subdivisions: 2,
    roughness: 0.26,
    innerLift: false,
  });

  ctx.restore();
  return finalizeSheet('flashWash', canvas, clampedW, clampedH, 1, dpr);
}

function paintBigSwaySprite(
  seed: number,
  tone: TimeOfDayTone,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 36;
  const tileH = 36;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;
  const leafColor = tone === 'night' ? P.sageMid : P.sageDeep;
  const warmLeaf = tone === 'twilight' ? P.terracottaMid : P.sageMid;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  paintOrganicBlob(ctx, clampedW * 0.44, clampedH * 0.52, 8.5, 4.5, seed, {
    fill: leafColor,
    edgeColor: P.inkWalnut,
    bleedColor: warmLeaf,
    glazes: 2,
    baseAlpha: 0.48,
    edgeAlpha: 0.42,
    edgeWidth: 0.85,
    subdivisions: 2,
    roughness: 0.24,
  });
  paintOrganicBlob(ctx, clampedW * 0.64, clampedH * 0.38, 6.2, 3.4, seed + 19, {
    fill: warmLeaf,
    edgeColor: P.inkWalnut,
    glazes: 2,
    baseAlpha: 0.44,
    edgeAlpha: 0.38,
    edgeWidth: 0.8,
    subdivisions: 2,
    roughness: 0.24,
  });

  ctx.restore();
  return finalizeSheet('bigSway', canvas, clampedW, clampedH, 1, dpr);
}

function paintSunDriftSprite(
  seed: number,
  scene: SceneState,
  condition: WatercolorCondition,
  dpr: number
): AmbientSpriteSheet | null {
  const tileW = 54;
  const tileH = 54;
  const created = createSheetCanvas(tileW, tileH, 1, dpr);
  if (!created) return null;
  const { canvas, ctx, clampedW, clampedH } = created;
  const palette = resolveScenePalette(scene.sunElevation, scene.isDay, condition);

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.rect(2, 2, clampedW - 4, clampedH - 4);
  ctx.clip();

  paintOrganicBlob(ctx, clampedW * 0.5, clampedH * 0.5, 19, 19, seed, {
    fill: palette.sunHalo,
    edgeColor: P.terracottaLight,
    bleedColor: P.butterMid,
    glazes: 3,
    baseAlpha: 0.3,
    edgeAlpha: 0.24,
    edgeWidth: 0.9,
    subdivisions: 2,
    roughness: 0.26,
    innerLift: false,
  });

  const rng = createSeededRng(seed + 13);
  const arcPts = makeEllipsePolygon(clampedW * 0.5, clampedH * 0.5, 17, 17, 10, rng, 0.1);
  drawBrokenPencilPath(ctx, arcPts.slice(0, 6), seed + 29, {
    color: P.terracottaMid,
    width: 0.65,
    alpha: 0.22,
    breakProb: 0.34,
  });

  ctx.restore();
  return finalizeSheet('sunDrift', canvas, clampedW, clampedH, 1, dpr);
}

export function paintSingleAmbientSprite(
  key: AmbientSpriteKey,
  condition: WatercolorCondition,
  paperTone: TimeOfDayTone,
  scene: SceneState,
  dpr: number
): AmbientSpriteSheet | null {
  const seed = hashString(`${condition}:${paperTone}:${key}`);
  switch (key) {
    case 'ripples':
      return paintRipplesSheet(seed, paperTone, dpr);
    case 'birds':
      return paintBirdsSheet(seed, paperTone, dpr);
    case 'cloudShadow':
      return paintCloudShadowSprite(seed, paperTone, dpr);
    case 'shootingStar':
      return paintShootingStarSprite(seed, dpr);
    case 'parallaxClouds':
      return paintParallaxCloudSprite(seed, paperTone, condition, dpr);
    case 'mistTrees':
      return paintMistTreesSprite(seed, paperTone, dpr);
    case 'drips':
      return paintDripsSprite(seed, paperTone, dpr);
    case 'slantedRain':
      return paintSlantedRainSprite(seed, paperTone, dpr);
    case 'snowFar':
      return paintSnowFlakeSprite('snowFar', seed, paperTone, dpr);
    case 'snowNear':
      return paintSnowFlakeSprite('snowNear', seed, paperTone, dpr);
    case 'stormPulse':
      return paintStormPulseSprite(seed, dpr);
    case 'flashWash':
      return paintFlashWashSprite(seed, dpr);
    case 'bigSway':
      return paintBigSwaySprite(seed, paperTone, dpr);
    case 'sunDrift':
      return paintSunDriftSprite(seed, scene, condition, dpr);
  }
}

export function getRequiredSpriteKeys(
  condition: WatercolorCondition,
  layers: Array<{ kind: AmbientLayerKind; variant?: string }>,
  hasFlash: boolean
): AmbientSpriteKey[] {
  const keys = new Set<AmbientSpriteKey>();
  for (const layer of layers) {
    if (layer.kind === 'drips' && layer.variant === 'slantedRain') {
      keys.add('slantedRain');
    } else {
      keys.add(layer.kind);
    }
  }
  if (hasFlash || condition === 'thunderstorms') {
    keys.add('flashWash');
  }
  return Array.from(keys);
}

export interface RequestAmbientSpritesParams {
  condition: WatercolorCondition;
  paperTone: TimeOfDayTone;
  scene: SceneState;
  dpr: number;
  requiredKeys: AmbientSpriteKey[];
  priority?: PaintPriority;
  isCurrent?: () => boolean;
  onSpriteReady?: (bank: AmbientSpriteBank) => void;
}

/**
 * Returns any cached ambient sprite bank immediately and queues missing
 * <=64x64 watercolor sprites through paintQueue (default 'near' priority).
 */
export function requestAmbientSprites({
  condition,
  paperTone,
  scene,
  dpr,
  requiredKeys,
  priority = 'near',
  isCurrent,
  onSpriteReady,
}: RequestAmbientSpritesParams): { bank: AmbientSpriteBank; cancel: () => void } {
  const cacheKey = buildAmbientSceneCacheKey(condition, paperTone, dpr);
  let entry = ambientCache.get(cacheKey);
  if (!entry) {
    entry = {
      cacheKey,
      condition,
      paperTone,
      dpr,
      bank: {},
      bytes: 0,
    };
    ambientCache.set(cacheKey, entry);
  }

  const cancels: Array<() => void> = [];
  for (const spriteKey of requiredKeys) {
    const existing = entry.bank[spriteKey];
    if (existing && existing.canvas.width > 0 && existing.canvas.height > 0) {
      continue;
    }

    const queueKey = `${cacheKey}:${spriteKey}`;
    const cancel = paintQueue.enqueue<AmbientSpriteSheet | null>({
      key: queueKey,
      priority,
      isCurrent,
      job: () =>
        safeRun(
          () => paintSingleAmbientSprite(spriteKey, condition, paperTone, scene, dpr),
          (err) => {
            const msg = err instanceof Error ? err.message : String(err);
            logDiagnostic('art', 'error', `Ortam katmanı hatası (${spriteKey})`, msg);
          }
        ) ?? null,
      onComplete: (sheet) => {
        if (!sheet || (isCurrent && !isCurrent())) return;
        const currentEntry = ambientCache.get(cacheKey) ?? entry!;
        currentEntry.bank[spriteKey] = sheet;
        ambientCache.set(cacheKey, currentEntry);
        ambientCache.refreshBytes(cacheKey);
        onSpriteReady?.(currentEntry.bank);
      },
    });
    cancels.push(cancel);
  }

  return {
    bank: entry.bank,
    cancel: () => {
      for (const c of cancels) c();
    },
  };
}
