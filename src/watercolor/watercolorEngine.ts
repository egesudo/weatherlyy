import { FLAGS } from '../config/flags';
import { logDiagnostic } from '../services/geolocationService';
import { SceneState, TimeOfDayTone } from '../types/weather';
import { safeRun } from '../utils/safeRun';
import { ResolvedScenePalette, resolveScenePalette } from './oklab';
import {
  measurePaintWithMarks,
  recordCacheEviction,
  recordCacheLookup,
} from './paintMetrics';
import {
  createPaintQueue,
  paintQueue,
  PaintPriority,
} from './paintQueue';
import {
  DetailSymbolType,
  WATERCOLOR_PALETTE as P,
  WatercolorCondition,
  mapSceneToCondition,
  quantizeSceneCacheKey,
} from './watercolorTypes';

export const LOOP_PERIOD_SEC = 24;
const SWAY_FRAMES = 6;
const STEP_FPS = 6; // ~4-8 fps storybook motion

export interface Point2D {
  x: number;
  y: number;
}

export interface SceneCloudBand {
  yFrac: number;
  w: number;
  h: number;
  cyclesPerLoop: number;
  phaseOffset: number;
  alphaScale: number;
}

export interface SceneSpriteBundle {
  key: string;
  dpr: number;
  width: number;
  height: number;
  variant: 'hero' | 'horizon';
  condition: WatercolorCondition;
  staticBase: HTMLCanvasElement;
  treeSwaySheet: HTMLCanvasElement | null;
  sunGlowSprite: HTMLCanvasElement | null;
  cloudSprites: HTMLCanvasElement[];
  cloudBands: SceneCloudBand[];
  starSprites?: HTMLCanvasElement[];
  mistSprite: HTMLCanvasElement | null;
  precipTile: HTMLCanvasElement | null;
  lightningSprite: HTMLCanvasElement | null;
  leafSprite: HTMLCanvasElement | null;
  complete?: boolean;
  buildToken?: number;
  isPrewarm?: boolean;
}

export interface BorderAlphaInspection {
  ok: boolean;
  checkedPixels: number;
  getImageDataCalls: number;
  maxBorderAlpha: number;
  firstViolation: { x: number; y: number; alpha: number } | null;
}

function isDebugIconsMode(): boolean {
  return (
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('debug') === 'icons'
  );
}

function isDevEnvironment(): boolean {
  return (
    typeof import.meta !== 'undefined' &&
    Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV)
  );
}

function shouldRunBorderAssertions(): boolean {
  return isDevEnvironment() || isDebugIconsMode();
}

/**
 * Inspects outer border pixels for alpha === 0 using at most 2 getImageData calls
 * (falls back gracefully when given minimal 1x1 test mocks).
 */
export function inspectCanvasBorderAlpha(
  canvas: HTMLCanvasElement
): BorderAlphaInspection {
  const w = canvas.width;
  const h = canvas.height;
  if (w < 2 || h < 2) {
    return {
      ok: true,
      checkedPixels: 0,
      getImageDataCalls: 0,
      maxBorderAlpha: 0,
      firstViolation: null,
    };
  }
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.getImageData !== 'function') {
    return {
      ok: true,
      checkedPixels: 0,
      getImageDataCalls: 0,
      maxBorderAlpha: 0,
      firstViolation: null,
    };
  }

  let getImageDataCalls = 0;
  let checkedPixels = 0;
  let maxBorderAlpha = 0;
  let firstViolation: { x: number; y: number; alpha: number } | null = null;

  const fullImg = ctx.getImageData(0, 0, w, h);
  getImageDataCalls += 1;

  if (fullImg && fullImg.data && fullImg.data.length >= w * h * 4) {
    const data = fullImg.data;
    const recordPixel = (x: number, y: number) => {
      const a = data[(y * w + x) * 4 + 3];
      checkedPixels += 1;
      if (a > maxBorderAlpha) maxBorderAlpha = a;
      if (a !== 0 && !firstViolation) {
        firstViolation = { x, y, alpha: a };
      }
    };

    // Top & bottom border rows
    for (let x = 0; x < w; x++) {
      recordPixel(x, 0);
      recordPixel(x, h - 1);
    }
    // Left & right border columns
    for (let y = 1; y < h - 1; y++) {
      recordPixel(0, y);
      recordPixel(w - 1, y);
    }
  } else {
    // Minimal mock canvas compatibility (single-pixel corner mocks)
    const corners: Array<[number, number]> = [
      [0, 0],
      [w - 1, 0],
      [0, h - 1],
      [w - 1, h - 1],
    ];
    for (const [x, y] of corners) {
      const a =
        x === 0 && y === 0 && fullImg?.data?.length === 4
          ? fullImg.data[3]
          : (() => {
              getImageDataCalls += 1;
              return ctx.getImageData(x, y, 1, 1).data[3];
            })();
      checkedPixels += 1;
      if (a > maxBorderAlpha) maxBorderAlpha = a;
      if (a !== 0 && !firstViolation) {
        firstViolation = { x, y, alpha: a };
      }
    }
  }

  return {
    ok: firstViolation === null,
    checkedPixels,
    getImageDataCalls,
    maxBorderAlpha,
    firstViolation,
  };
}

/**
 * Runtime assertion guaranteeing every painted sprite has transparent outer borders
 * (alpha === 0) so rectangular tile boxes can never appear.
 * In browser builds, runs only in DEV or ?debug=icons and never throws in production.
 */
export function assertCanvasCornersTransparent(
  canvas: HTMLCanvasElement,
  label = 'sprite'
): void {
  if (typeof window !== 'undefined' && !shouldRunBorderAssertions()) {
    return;
  }
  const result = inspectCanvasBorderAlpha(canvas);
  if (!result.ok && result.firstViolation) {
    const { x, y, alpha } = result.firstViolation;
    const message = `Opaque tile violation in "${label}": corner (${x},${y}) alpha=${alpha} (expected 0).`;
    if (typeof window !== 'undefined' && !isDevEnvironment()) {
      console.warn(message);
      logDiagnostic('art', 'warn', message);
      return;
    }
    throw new Error(message);
  }
}

// Deterministic seeded PRNG so watercolor edges never flicker
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function subdividePolygon(
  points: Point2D[],
  iterations: number,
  roughness: number,
  rng: () => number
): Point2D[] {
  let current = points.slice();
  for (let iter = 0; iter < iterations; iter++) {
    const next: Point2D[] = [];
    const scale = roughness * Math.pow(0.56, iter);
    for (let i = 0; i < current.length; i++) {
      const a = current[i];
      const b = current[(i + 1) % current.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      const nx = len > 0 ? -dy / len : 0;
      const ny = len > 0 ? dx / len : 0;
      const offset = (rng() - 0.5) * len * scale;
      const slide = 0.41 + rng() * 0.18;
      next.push(a);
      next.push({
        x: a.x + dx * slide + nx * offset,
        y: a.y + dy * slide + ny * offset,
      });
    }
    current = next;
  }
  return current;
}

export function makeEllipsePolygon(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  vertices: number,
  rng: () => number,
  wobble = 0.16
): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i < vertices; i++) {
    const angle = (i / vertices) * Math.PI * 2;
    const radialJitter = 1 + (rng() - 0.5) * wobble * 2;
    pts.push({
      x: cx + Math.cos(angle) * rx * radialJitter,
      y: cy + Math.sin(angle) * ry * radialJitter,
    });
  }
  return pts;
}

export function traceClosedPath(ctx: CanvasRenderingContext2D, pts: Point2D[]): void {
  if (pts.length < 3) return;
  ctx.beginPath();
  const firstMidX = (pts[pts.length - 1].x + pts[0].x) / 2;
  const firstMidY = (pts[pts.length - 1].y + pts[0].y) / 2;
  ctx.moveTo(firstMidX, firstMidY);
  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % pts.length];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }
  ctx.closePath();
}

export interface WashStyle {
  fill: string;
  edgeColor?: string;
  bleedColor?: string;
  glazes?: number;
  baseAlpha?: number;
  roughness?: number;
  subdivisions?: number;
  edgeAlpha?: number;
  edgeWidth?: number;
  innerLift?: boolean;
  splashes?: number;
  paperTone?: TimeOfDayTone;
}

// Traditional watercolor wash: translucent glazes, destination-out center lift, wet-in-wet bleed, backrun rim, dropped splashes
export function paintWatercolorWash(
  ctx: CanvasRenderingContext2D,
  basePolygon: Point2D[],
  seed: number,
  style: WashStyle
): void {
  const rng = createSeededRng(seed);
  const glazes = style.glazes ?? 3;
  const baseAlpha = style.baseAlpha ?? 0.24;
  const subdivisions = style.subdivisions ?? 3;
  const roughness = style.roughness ?? 0.32;

  let cx = 0;
  let cy = 0;
  let maxRadius = 8;
  for (const p of basePolygon) {
    cx += p.x;
    cy += p.y;
  }
  cx /= Math.max(1, basePolygon.length);
  cy /= Math.max(1, basePolygon.length);
  for (const p of basePolygon) {
    maxRadius = Math.max(maxRadius, Math.hypot(p.x - cx, p.y - cy));
  }

  ctx.save();
  for (let g = 0; g < glazes; g++) {
    const poly = subdividePolygon(basePolygon, subdivisions, roughness, rng);
    const shiftX = (rng() - 0.5) * 1.8;
    const shiftY = (rng() - 0.5) * 1.8;
    const shifted = poly.map((p) => ({ x: p.x + shiftX, y: p.y + shiftY }));

    traceClosedPath(ctx, shifted);
    ctx.globalAlpha = baseAlpha * (0.8 + rng() * 0.36);
    ctx.fillStyle = style.fill;
    ctx.fill();

    // Wet-in-wet pigment bloom inside the middle glaze
    if (style.bleedColor && g === Math.floor(glazes / 2)) {
      const bleedShiftX = (rng() - 0.5) * maxRadius * 0.24;
      const bleedShiftY = (rng() - 0.5) * maxRadius * 0.2;
      const inner = shifted.map((p) => ({
        x: cx + bleedShiftX + (p.x - cx) * (0.58 + rng() * 0.16),
        y: cy + bleedShiftY + (p.y - cy) * (0.58 + rng() * 0.16),
      }));
      traceClosedPath(ctx, inner);
      ctx.globalAlpha = baseAlpha * 0.78;
      ctx.fillStyle = style.bleedColor;
      ctx.fill();
    }
  }

  // Lighter pooled watercolor center carved gently via destination-out (keeps transparent alpha intact!)
  if (style.innerLift !== false && maxRadius > 8) {
    const liftPoly = subdividePolygon(
      basePolygon.map((p) => ({
        x: cx + (p.x - cx) * 0.56,
        y: cy + (p.y - cy) * 0.52,
      })),
      Math.max(1, subdivisions - 1),
      roughness * 0.65,
      rng
    );
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    traceClosedPath(ctx, liftPoly);
    ctx.globalAlpha = 0.15;
    ctx.fillStyle = '#000000';
    ctx.fill();
    ctx.restore();
  }

  // Crinkled-rim backrun + darker drying edge where water pools
  if (style.edgeColor) {
    const backrunPoly = subdividePolygon(basePolygon, subdivisions, roughness * 1.02, rng);
    traceClosedPath(ctx, backrunPoly);
    ctx.globalAlpha = style.edgeAlpha ?? 0.24;
    ctx.strokeStyle = style.edgeColor;
    ctx.lineWidth = style.edgeWidth ?? 1.25;
    ctx.lineJoin = 'round';
    ctx.stroke();

    const innerBackrun = backrunPoly.map((p) => ({
      x: cx + (p.x - cx) * (0.93 + (rng() - 0.5) * 0.04),
      y: cy + (p.y - cy) * (0.93 + (rng() - 0.5) * 0.04),
    }));
    traceClosedPath(ctx, innerBackrun);
    ctx.globalAlpha = (style.edgeAlpha ?? 0.24) * 0.52;
    ctx.lineWidth = Math.max(0.6, (style.edgeWidth ?? 1.25) * 0.58);
    ctx.stroke();
  }

  // Tiny dropped pigment splashes near wet edge
  const splashCount = style.splashes ?? 0;
  for (let s = 0; s < splashCount; s++) {
    const angle = rng() * Math.PI * 2;
    const dist = maxRadius * (0.72 + rng() * 0.42);
    const sx = cx + Math.cos(angle) * dist;
    const sy = cy + Math.sin(angle) * dist * 0.72;
    const sr = 0.7 + rng() * 1.6;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.globalAlpha = baseAlpha * (0.45 + rng() * 0.4);
    ctx.fillStyle = style.edgeColor ?? style.fill;
    ctx.fill();
  }

  ctx.restore();
}

export function paintOrganicBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: number,
  style: WashStyle
): void {
  const rng = createSeededRng(seed);
  const base = makeEllipsePolygon(cx, cy, rx, ry, 10, rng, 0.16);
  paintWatercolorWash(ctx, base, seed + 17, style);
}

// Loose, light, slightly broken graphite pencil stroke offset gently from color edges
export function drawBrokenPencilPath(
  ctx: CanvasRenderingContext2D,
  points: Point2D[],
  seed: number,
  options?: { color?: string; width?: number; alpha?: number; wobble?: number; breakProb?: number }
): void {
  if (points.length < 2) return;
  const rng = createSeededRng(seed);
  const color = options?.color ?? P.inkPencil;
  const width = options?.width ?? 0.95;
  const alpha = options?.alpha ?? 0.5;
  const wobble = options?.wobble ?? 0.85;
  const breakProb = options?.breakProb ?? 0.18;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 1; i < points.length; i++) {
    if (rng() < breakProb && points.length > 3) continue;
    const prev = points[i - 1];
    const curr = points[i];
    const ox = (rng() - 0.5) * 1.3;
    const oy = (rng() - 0.5) * 1.3;
    const midX = (prev.x + curr.x) / 2 + (rng() - 0.5) * wobble + ox;
    const midY = (prev.y + curr.y) / 2 + (rng() - 0.5) * wobble + oy;

    ctx.beginPath();
    ctx.globalAlpha = alpha * (0.65 + rng() * 0.48);
    ctx.moveTo(prev.x + ox * 0.7, prev.y + oy * 0.7);
    ctx.quadraticCurveTo(midX, midY, curr.x + ox * 0.7, curr.y + oy * 0.7);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawPencilPath(
  ctx: CanvasRenderingContext2D,
  points: Point2D[],
  seed: number,
  options?: { color?: string; width?: number; alpha?: number; wobble?: number }
): void {
  drawBrokenPencilPath(ctx, points, seed, { ...options, breakProb: 0.14 });
}

export function drawPencilArc(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  seed: number,
  options?: { color?: string; width?: number; alpha?: number }
): void {
  const steps = Math.max(8, Math.round(Math.abs(endAngle - startAngle) * 10));
  const rng = createSeededRng(seed);
  const pts: Point2D[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = startAngle + ((endAngle - startAngle) * i) / steps;
    const j = (rng() - 0.5) * 1.15;
    pts.push({
      x: cx + Math.cos(a) * (r + j),
      y: cy + Math.sin(a) * (r + j),
    });
  }
  drawBrokenPencilPath(ctx, pts, seed + 5, { ...options, breakProb: 0.2 });
}

function buildNoiseDisplacedPerimeter(
  w: number,
  h: number,
  insetFracX: number,
  insetFracY: number,
  seed: number
): Point2D[] {
  const rng = createSeededRng(seed);
  const left = w * insetFracX;
  const right = w * (1 - insetFracX);
  const top = h * insetFracY;
  const bottom = h * (1 - insetFracY);
  const spanX = right - left;
  const spanY = bottom - top;
  const pts: Point2D[] = [];
  const segX = 14;
  const segY = 6;

  // Top edge (left -> right)
  for (let i = 0; i < segX; i++) {
    const u = i / segX;
    const edgePin = Math.sin(u * Math.PI);
    const wave =
      Math.sin(u * Math.PI * 5 + rng() * 2) * h * 0.032 +
      (rng() - 0.5) * h * 0.042;
    pts.push({
      x: left + u * spanX,
      y: top + (1 - edgePin) * h * 0.045 + wave,
    });
  }
  // Right edge (top -> bottom)
  for (let i = 0; i < segY; i++) {
    const u = i / segY;
    const wave = (rng() - 0.5) * w * 0.038;
    pts.push({
      x: right + wave - Math.pow(Math.abs(u - 0.5) * 2, 1.5) * w * 0.03,
      y: top + u * spanY,
    });
  }
  // Bottom edge (right -> left)
  for (let i = 0; i < segX; i++) {
    const u = i / segX;
    const edgePin = Math.sin(u * Math.PI);
    const wave =
      Math.cos(u * Math.PI * 6 + rng() * 2) * h * 0.038 +
      (rng() - 0.5) * h * 0.045;
    pts.push({
      x: right - u * spanX,
      y: bottom - (1 - edgePin) * h * 0.055 + wave,
    });
  }
  // Left edge (bottom -> top)
  for (let i = 0; i < segY; i++) {
    const u = i / segY;
    const wave = (rng() - 0.5) * w * 0.038;
    pts.push({
      x: left + wave + Math.pow(Math.abs(u - 0.5) * 2, 1.5) * w * 0.03,
      y: bottom - u * spanY,
    });
  }

  const rawPoly = subdividePolygon(pts, 2, 0.22, rng);
  const marginX = Math.max(3, w * 0.014);
  const marginY = Math.max(3, h * 0.022);
  return rawPoly.map((p) => ({
    x: Math.max(marginX, Math.min(w - marginX, p.x)),
    y: Math.max(marginY, Math.min(h - marginY, p.y)),
  }));
}

/**
 * Masks any painted canvas with a noise-displaced ragged deckle edge so it fades
 * organically onto the bare page paper—no rectangular crops and zero HTML gradient bars.
 */
function applyRaggedDeckleEdge(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  insetFracX = 0.045,
  insetFracY = 0.065
): void {
  const maskCanvas =
    typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!maskCanvas) return;

  maskCanvas.width = Math.max(4, Math.round(w));
  maskCanvas.height = Math.max(4, Math.round(h));
  const mctx = maskCanvas.getContext('2d');
  if (!mctx) return;

  mctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
  const layers = [
    { ix: insetFracX * 0.65, iy: insetFracY * 0.65, alpha: 0.34, s: seed + 1 },
    { ix: insetFracX * 0.95, iy: insetFracY * 0.95, alpha: 0.45, s: seed + 19 },
    { ix: insetFracX * 1.3, iy: insetFracY * 1.3, alpha: 0.85, s: seed + 37 },
  ];

  mctx.fillStyle = '#000000';
  for (const layer of layers) {
    const poly = buildNoiseDisplacedPerimeter(
      maskCanvas.width,
      maskCanvas.height,
      layer.ix,
      layer.iy,
      layer.s
    );
    traceClosedPath(mctx, poly);
    mctx.globalAlpha = layer.alpha;
    mctx.fill();
  }

  // Guarantee the outermost 2px frame of the deckle mask stays strictly transparent
  const mw = maskCanvas.width;
  const mh = maskCanvas.height;
  mctx.clearRect(0, 0, mw, 2);
  mctx.clearRect(0, mh - 2, mw, 2);
  mctx.clearRect(0, 0, 2, mh);
  mctx.clearRect(mw - 2, 0, 2, mh);

  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(maskCanvas, 0, 0, w, h);
  ctx.restore();
  maskCanvas.width = 0;
  maskCanvas.height = 0;
}

// Cached seamless cold-press cotton paper grain canvas (generated once!)
let cachedPaperTile: HTMLCanvasElement | null = null;

export function getPaperGrainTile(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedPaperTile) return cachedPaperTile;

  const size = 160;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  const img = tctx.createImageData(size, size);
  const data = img.data;
  const rng = createSeededRng(42019);

  for (let i = 0; i < data.length; i += 4) {
    const grain = 236 + Math.floor((rng() - 0.5) * 34);
    data[i] = Math.min(255, grain + 4);
    data[i + 1] = Math.min(255, grain + 1);
    data[i + 2] = Math.max(0, grain - 7);
    data[i + 3] = 255;
  }
  tctx.putImageData(img, 0, 0);
  cachedPaperTile = tile;
  return cachedPaperTile;
}

/**
 * Applies warm paper grain ONLY over already-painted opaque/translucent pixels via 'source-atop',
 * preserving 0 alpha across empty/transparent areas so rectangular tiles can NEVER appear.
 */
export function applyPaperGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  alpha = 0.16
): void {
  const tile = getPaperGrainTile();
  if (!tile) return;
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.globalAlpha = alpha;
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

const trackedLiveCanvases = new WeakSet<HTMLCanvasElement>();
let liveCanvasCount = 0;

export function registerLiveCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return;
  if (trackedLiveCanvases.has(canvas)) return;
  trackedLiveCanvases.add(canvas);
  liveCanvasCount += 1;
}

export function getLiveCanvasCount(): number {
  return liveCanvasCount;
}

export const SPRITE_SAFE_MARGIN_PX = 2;

export function getMistSpriteDimensions(
  width: number,
  variant: 'hero' | 'horizon'
): { width: number; height: number } {
  return {
    width: Math.round(width * 0.66),
    height: variant === 'horizon' ? 48 : 32,
  };
}

function makeOffscreenCanvas(
  width: number,
  height: number,
  dpr: number,
  painter: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  skipPaperGrain = false,
  debugLabel = 'offscreen'
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(width * dpr));
  canvas.height = Math.max(2, Math.round(height * dpr));
  registerLiveCanvas(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    releaseCanvasMemory(canvas);
    return null;
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(dpr, dpr);
  const margin = width >= 10 && height >= 10 ? SPRITE_SAFE_MARGIN_PX : 1;
  if (width > margin * 2 && height > margin * 2) {
    ctx.beginPath();
    ctx.rect(margin, margin, width - margin * 2, height - margin * 2);
    ctx.clip();
  }
  safeRun(
    () => {
      painter(ctx, width, height);
      if (!skipPaperGrain) {
        applyPaperGrain(ctx, width, height, 0.14);
      }
    },
    (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      logDiagnostic('art', 'error', `Katman çiziminde hata (${debugLabel})`, msg);
    }
  );
  ctx.restore();

  if (shouldRunBorderAssertions()) {
    assertCanvasCornersTransparent(canvas, debugLabel);
  }
  return canvas;
}

const staticLayerCache = new Map<string, HTMLCanvasElement>();
const STATIC_LAYER_CACHE_MAX_ENTRIES = 220;

export function releaseCanvasMemory(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  if (trackedLiveCanvases.delete(canvas)) {
    liveCanvasCount = Math.max(0, liveCanvasCount - 1);
  }
  if (canvas.width !== 0) canvas.width = 0;
  if (canvas.height !== 0) canvas.height = 0;
}

export function getCachedCanvasIfPresent(cacheKey: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const existing = staticLayerCache.get(cacheKey);
  if (!existing) return null;
  if (FLAGS.artV2) {
    staticLayerCache.delete(cacheKey);
    staticLayerCache.set(cacheKey, existing);
  }
  recordCacheLookup(true);
  return existing;
}

export function paintForecastWashPlaceholder(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): void {
  const rng = createSeededRng(104729);
  const poly = makeEllipsePolygon(w / 2, h / 2, w * 0.3, h * 0.24, 9, rng, 0.14);
  ctx.save();
  traceClosedPath(ctx, poly);
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = P.skyLight;
  ctx.fill();
  ctx.restore();
}

export function getOrCreateCachedCanvas(
  cacheKey: string,
  width: number,
  height: number,
  dpr: number,
  painter: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  skipPaperGrain = false
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const existing = staticLayerCache.get(cacheKey);
  if (existing) {
    if (FLAGS.artV2) {
      staticLayerCache.delete(cacheKey);
      staticLayerCache.set(cacheKey, existing);
    }
    recordCacheLookup(true);
    return existing;
  }

  recordCacheLookup(false);
  const canvas = measurePaintWithMarks('icon', cacheKey, () =>
    makeOffscreenCanvas(width, height, dpr, painter, skipPaperGrain, cacheKey)
  );
  if (!canvas) return null;

  if (staticLayerCache.size >= STATIC_LAYER_CACHE_MAX_ENTRIES) {
    const firstKey = staticLayerCache.keys().next().value;
    if (firstKey) {
      const oldest = staticLayerCache.get(firstKey);
      staticLayerCache.delete(firstKey);
      if (oldest) {
        releaseCanvasMemory(oldest);
        recordCacheEviction(1);
      }
    }
  }
  staticLayerCache.set(cacheKey, canvas);
  return canvas;
}

function paintStackedGlowWashes(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseRadius: number,
  haloColor: string,
  rimColor: string,
  seed: number,
  baseAlpha = 0.14
): void {
  const rings = [
    { scale: 1.55, alpha: baseAlpha * 0.72, edgeAlpha: 0.08, s: seed + 1 },
    { scale: 1.32, alpha: baseAlpha * 0.9, edgeAlpha: 0.1, s: seed + 11 },
    { scale: 1.12, alpha: baseAlpha * 1.12, edgeAlpha: 0.12, s: seed + 23 },
  ];
  for (const ring of rings) {
    paintOrganicBlob(ctx, cx, cy, baseRadius * ring.scale, baseRadius * ring.scale * 0.96, ring.s, {
      fill: haloColor,
      edgeColor: rimColor,
      glazes: 1,
      baseAlpha: ring.alpha,
      edgeAlpha: ring.edgeAlpha,
      edgeWidth: 0.85,
      roughness: 0.18,
      subdivisions: 2,
      innerLift: false,
    });
  }
}

// Paint moon with crescent nibble cleanly on an isolated transparent canvas (NO dark ring outline!)
function paintIsolatedMoonSprite(
  radius: number,
  moonPhase: number,
  pal: ResolvedScenePalette,
  seed: number,
  forceCrescent: boolean,
  withHalo: boolean
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const box = Math.ceil(radius * 5.0);
  const canvas = document.createElement('canvas');
  canvas.width = box;
  canvas.height = box;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, box, box);
  ctx.save();
  if (box > SPRITE_SAFE_MARGIN_PX * 2) {
    ctx.beginPath();
    ctx.rect(
      SPRITE_SAFE_MARGIN_PX,
      SPRITE_SAFE_MARGIN_PX,
      box - SPRITE_SAFE_MARGIN_PX * 2,
      box - SPRITE_SAFE_MARGIN_PX * 2
    );
    ctx.clip();
  }
  const cx = box / 2;
  const cy = box / 2;

  if (withHalo) {
    paintStackedGlowWashes(ctx, cx, cy, radius * 1.15, pal.moonHalo, pal.cloudRim, seed + 5, 0.13);
  }

  // Painted cream moon disc (transparent destination-out cut carves shadow cleanly)
  paintOrganicBlob(ctx, cx, cy, radius, radius, seed + 2, {
    fill: pal.moonCream,
    bleedColor: '#FFFFFF',
    glazes: 2,
    baseAlpha: 0.56,
    roughness: 0.1,
    subdivisions: 2,
    innerLift: false,
  });

  if (forceCrescent) {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000000';
    ctx.globalAlpha = 0.98;
    ctx.beginPath();
    ctx.arc(cx + radius * 0.42, cy - radius * 0.16, radius * 0.82, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    const p = ((moonPhase % 1) + 1) % 1;
    const fullness = (1 - Math.cos(2 * Math.PI * p)) / 2;
    if (fullness < 0.93) {
      const sign = p < 0.5 ? -1 : 1;
      const offsetFrac = 0.22 + fullness * 1.18;
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000000';
      ctx.globalAlpha = 0.96;
      ctx.beginPath();
      ctx.arc(cx + sign * radius * offsetFrac, cy - radius * 0.1, radius * 0.94, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.restore();
  if (shouldRunBorderAssertions()) {
    assertCanvasCornersTransparent(canvas, 'isolatedMoon');
  }
  return canvas;
}

function paintSplashStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
  seed: number
): void {
  const rng = createSeededRng(seed);
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.ellipse(
    x + (rng() - 0.5) * 0.8,
    y + (rng() - 0.5) * 0.8,
    r * (0.9 + rng() * 0.45),
    r * (0.75 + rng() * 0.45),
    rng() * Math.PI,
    0,
    Math.PI * 2
  );
  ctx.fill();
  ctx.restore();
}

// Multi-lobed cloud sprite painted with at most 4 washes & OKLab palette
type CloudWashTone = 'light' | 'mid' | 'storm' | 'night';

function paintWatercolorCloud(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  seed: number,
  tone: CloudWashTone,
  pal: ResolvedScenePalette,
  options?: { drawPencil?: boolean; maxWashes?: boolean }
): void {
  const fillPrimary =
    tone === 'storm'
      ? pal.cloudRim
      : tone === 'night'
        ? pal.cloudFill
        : tone === 'mid'
          ? pal.cloudFill
          : pal.cloudFill;
  const edge =
    tone === 'storm'
      ? pal.trees
      : tone === 'night'
        ? pal.cloudRim
        : pal.cloudRim;

  const glazes = options?.maxWashes ? 1 : 2;
  paintOrganicBlob(ctx, cx, cy - 2.6 * scale, 12.5 * scale, 8 * scale, seed + 1, {
    fill: fillPrimary,
    edgeColor: edge,
    glazes,
    baseAlpha: tone === 'night' ? 0.55 : 0.46,
    edgeAlpha: tone === 'night' ? 0.36 : 0.28,
    edgeWidth: 0.95,
    innerLift: false,
  });
  paintOrganicBlob(ctx, cx - 9.2 * scale, cy + 2 * scale, 9 * scale, 6 * scale, seed + 2, {
    fill: fillPrimary,
    edgeColor: edge,
    glazes: 1,
    baseAlpha: tone === 'night' ? 0.5 : 0.42,
    edgeAlpha: 0.25,
    edgeWidth: 0.85,
    innerLift: false,
  });
  paintOrganicBlob(ctx, cx + 9.8 * scale, cy + 2.2 * scale, 9.5 * scale, 6 * scale, seed + 3, {
    fill: fillPrimary,
    edgeColor: edge,
    glazes: 1,
    baseAlpha: tone === 'night' ? 0.5 : 0.42,
    edgeAlpha: 0.25,
    edgeWidth: 0.85,
    innerLift: false,
  });

  // Unpainted/lifted top-left cloud crown reserve
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const rng = createSeededRng(seed + 44);
  const reserve = subdividePolygon(
    makeEllipsePolygon(cx - 2 * scale, cy - 4.8 * scale, 7.2 * scale, 3.2 * scale, 8, rng, 0.2),
    1,
    0.2,
    rng
  );
  traceClosedPath(ctx, reserve);
  ctx.globalAlpha = 0.26;
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.restore();

  if (options?.drawPencil) {
    drawBrokenPencilPath(
      ctx,
      [
        { x: cx - 15 * scale, y: cy + 8 * scale },
        { x: cx - 4 * scale, y: cy + 9.2 * scale },
        { x: cx + 7 * scale, y: cy + 8.6 * scale },
        { x: cx + 15 * scale, y: cy + 7.2 * scale },
      ],
      seed + 9,
      {
        color: pal.pencilInk,
        width: Math.max(0.75, 0.9 * scale),
        alpha: 0.42,
      }
    );
  }
}

function paintSimpleTreeSilhouette(
  ctx: CanvasRenderingContext2D,
  x: number,
  baseY: number,
  height: number,
  rx: number,
  ry: number,
  pal: ResolvedScenePalette,
  seed: number,
  lean = 0,
  drawPencil = true
): void {
  // Thin dark botanical trunk + 1–2 branches
  drawBrokenPencilPath(
    ctx,
    [
      { x, y: baseY + 6 },
      { x: x + lean * 0.4, y: baseY - height * 0.45 },
      { x: x + lean * 0.85, y: baseY - height * 0.85 },
    ],
    seed + 1,
    { color: pal.trees, width: Math.max(1.2, rx * 0.14), alpha: 0.9, breakProb: 0 }
  );
  drawBrokenPencilPath(
    ctx,
    [
      { x: x + lean * 0.42, y: baseY - height * 0.45 },
      { x: x + rx * 0.42 + lean * 0.7, y: baseY - height * 0.72 },
    ],
    seed + 3,
    { color: pal.trees, width: 0.95, alpha: 0.8, breakProb: 0.05 }
  );

  // Dark silhouette crown (NO bright mint lollipops)
  const crownX = x + lean * 0.85;
  const crownY = baseY - height * 0.94;
  paintOrganicBlob(ctx, crownX, crownY, rx, ry, seed + 5, {
    fill: pal.trees,
    edgeColor: pal.trees,
    glazes: 3,
    baseAlpha: 0.62,
    edgeAlpha: 0.42,
    edgeWidth: 1.0,
    roughness: 0.28,
    subdivisions: 2,
    innerLift: false,
  });

  if (drawPencil) {
    drawBrokenPencilPath(
      ctx,
      [
        { x: crownX - rx * 0.85, y: crownY + ry * 0.2 },
        { x: crownX - rx * 0.25, y: crownY - ry * 0.85 },
        { x: crownX + rx * 0.72, y: crownY - ry * 0.45 },
        { x: crownX + rx * 0.88, y: crownY + ry * 0.3 },
      ],
      seed + 17,
      { color: pal.pencilInk, width: 0.8, alpha: 0.4, breakProb: 0.22 }
    );
  }
}

function paintRainDrop(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  len: number,
  color: string,
  width: number,
  alpha: number
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - len * 0.24, y + len);
  ctx.stroke();
  ctx.restore();
}

// Paint static base layer for Weather Icons (44–48px visual, 3x supersampled, max 4 washes, pencil only >= 48px)
export function paintForecastStaticLayerFromScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: SceneState,
  visualSize = w
): void {
  const condition = mapSceneToCondition(scene);
  paintForecastStaticLayer(
    ctx,
    w,
    h,
    condition,
    scene.isDay,
    scene.paperTone,
    scene.moonPhase,
    scene.sunElevation,
    visualSize
  );
}

export function paintForecastStaticLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  condition: WatercolorCondition,
  isDay: boolean,
  paperTone: TimeOfDayTone = 'day',
  moonPhase = 0.25,
  sunElevation = isDay ? 0.5 : -0.45,
  visualSize = w
): void {
  const cx = w / 2;
  const cy = h / 2;
  const seed = hashString(`forecast:${condition}:${isDay}:${paperTone}`);
  const pal = resolveScenePalette(sunElevation, isDay, condition);
  const allowPencil = visualSize >= 48;

  switch (condition) {
    case 'clear': {
      if (!isDay) {
        // "Açık Gece": cream #F1E6C8 crescent over pale indigo #8E9BB8 wash + 2 tiny splash stars (NO ringed disc)
        paintOrganicBlob(ctx, cx, cy, w * 0.34, h * 0.34, seed + 1, {
          fill: pal.moonHalo,
          glazes: 2,
          baseAlpha: 0.16,
          roughness: 0.22,
          innerLift: false,
        });
        const moonCanvas = paintIsolatedMoonSprite(
          w * 0.22,
          moonPhase,
          pal,
          seed + 3,
          true, // Conventional crisp crescent on night icons
          false
        );
        if (moonCanvas) {
          ctx.drawImage(
            moonCanvas,
            cx - moonCanvas.width / 2,
            cy - moonCanvas.height / 2
          );
        }
        // 2 tiny dropped splash stars
        paintSplashStar(ctx, cx - w * 0.24, cy - h * 0.2, w * 0.032, pal.moonCream, 0.92, seed + 9);
        paintSplashStar(ctx, cx + w * 0.23, cy + h * 0.22, w * 0.026, pal.moonCream, 0.86, seed + 12);
      } else {
        // Daytime Clear Sun (<= 3 washes, pencil rays only >= 48px)
        paintOrganicBlob(ctx, cx, cy, w * 0.33, h * 0.33, seed + 1, {
          fill: pal.sunHalo,
          glazes: 1,
          baseAlpha: 0.28,
          innerLift: false,
        });
        paintOrganicBlob(ctx, cx, cy, w * 0.21, h * 0.21, seed + 2, {
          fill: pal.sunCore,
          edgeColor: '#C9A449',
          glazes: 2,
          baseAlpha: 0.45,
          edgeAlpha: 0.34,
          edgeWidth: 1.0,
          innerLift: true,
        });
        if (allowPencil) {
          const rays = 8;
          for (let i = 0; i < rays; i++) {
            const a = (i / rays) * Math.PI * 2;
            drawBrokenPencilPath(
              ctx,
              [
                { x: cx + Math.cos(a) * w * 0.28, y: cy + Math.sin(a) * w * 0.28 },
                { x: cx + Math.cos(a) * w * 0.38, y: cy + Math.sin(a) * w * 0.38 },
              ],
              seed + i,
              { color: pal.pencilInk, width: 0.85, alpha: 0.5, breakProb: 0 }
            );
          }
        }
      }
      break;
    }

    case 'mainlyClear':
    case 'partlyCloudy': {
      const orbX = condition === 'mainlyClear' ? cx + w * 0.1 : cx + w * 0.14;
      const orbY = condition === 'mainlyClear' ? cy - h * 0.08 : cy - h * 0.13;
      const orbR = w * 0.18;

      if (!isDay) {
        const moonCanvas = paintIsolatedMoonSprite(orbR, moonPhase, pal, seed + 2, true, false);
        if (moonCanvas) {
          ctx.drawImage(moonCanvas, orbX - moonCanvas.width / 2, orbY - moonCanvas.height / 2);
        }
        paintSplashStar(ctx, cx - w * 0.26, cy - h * 0.22, w * 0.025, pal.moonCream, 0.85, seed + 8);
      } else {
        paintOrganicBlob(ctx, orbX, orbY, orbR, orbR, seed + 2, {
          fill: pal.sunCore,
          edgeColor: '#C9A449',
          glazes: 2,
          baseAlpha: 0.45,
          edgeAlpha: 0.3,
          edgeWidth: 0.9,
          innerLift: false,
        });
      }

      const cloudScale = condition === 'mainlyClear' ? w / 68 : w / 54;
      paintWatercolorCloud(
        ctx,
        cx - w * 0.06,
        cy + h * 0.12,
        cloudScale,
        seed + 55,
        isDay ? 'light' : 'night',
        pal,
        { drawPencil: allowPencil, maxWashes: true }
      );
      break;
    }

    case 'cloudy':
    case 'overcast': {
      paintWatercolorCloud(
        ctx,
        cx + w * 0.08,
        cy - h * 0.07,
        w / 58,
        seed + 70,
        isDay ? 'mid' : 'night',
        pal,
        { drawPencil: allowPencil, maxWashes: true }
      );
      paintWatercolorCloud(
        ctx,
        cx - w * 0.06,
        cy + h * 0.08,
        w / 52,
        seed + 75,
        condition === 'overcast' ? 'storm' : isDay ? 'mid' : 'night',
        pal,
        { drawPencil: allowPencil, maxWashes: true }
      );
      break;
    }

    case 'fog': {
      for (let i = 0; i < 3; i++) {
        const y = h * (0.34 + i * 0.16);
        paintOrganicBlob(ctx, cx + (i % 2 === 0 ? -2 : 2), y, w * 0.31, h * 0.085, seed + 90 + i, {
          fill: isDay ? pal.skyMid : pal.cloudFill,
          edgeColor: pal.cloudRim,
          glazes: 1,
          baseAlpha: isDay ? 0.36 : 0.42,
          edgeAlpha: 0.22,
          innerLift: false,
        });
        if (allowPencil) {
          drawBrokenPencilPath(
            ctx,
            [
              { x: w * 0.2, y },
              { x: w * 0.5, y: y + (i % 2 === 0 ? -1.1 : 1.1) },
              { x: w * 0.8, y },
            ],
            seed + 95 + i,
            { color: pal.pencilInk, width: 0.85, alpha: 0.45 }
          );
        }
      }
      break;
    }

    case 'drizzle':
    case 'lightRain':
    case 'heavyRain': {
      const tone: CloudWashTone = condition === 'heavyRain' ? 'storm' : isDay ? 'mid' : 'night';
      paintWatercolorCloud(ctx, cx, cy - h * 0.11, w / 54, seed + 100, tone, pal, {
        drawPencil: allowPencil,
        maxWashes: true,
      });
      const count = condition === 'drizzle' ? 3 : condition === 'lightRain' ? 4 : 5;
      const len = condition === 'drizzle' ? h * 0.11 : condition === 'heavyRain' ? h * 0.23 : h * 0.17;
      for (let i = 0; i < count; i++) {
        const rx = w * (0.28 + (i / Math.max(count - 1, 1)) * 0.44);
        const startY = h * 0.6;
        paintRainDrop(
          ctx,
          rx,
          startY + (i % 2) * 1.5,
          len,
          pal.rain,
          condition === 'heavyRain' ? 1.55 : 1.25,
          condition === 'drizzle' ? 0.68 : 0.88
        );
      }
      break;
    }

    case 'snow':
    case 'snowShowers': {
      paintWatercolorCloud(
        ctx,
        cx,
        cy - h * 0.11,
        w / 54,
        seed + 120,
        isDay ? 'light' : 'night',
        pal,
        { drawPencil: allowPencil, maxWashes: true }
      );
      const flakes = condition === 'snowShowers' ? 5 : 4;
      for (let i = 0; i < flakes; i++) {
        const fx = w * (0.27 + (i / Math.max(flakes - 1, 1)) * 0.46);
        const fy = h * (0.67 + (i % 2) * 0.11);
        paintSplashStar(ctx, fx, fy, w * 0.042, pal.moonCream, 0.92, seed + 125 + i);
      }
      break;
    }

    case 'thunderstorms': {
      paintWatercolorCloud(ctx, cx, cy - h * 0.13, w / 54, seed + 150, 'storm', pal, {
        drawPencil: allowPencil,
        maxWashes: true,
      });
      ctx.save();
      ctx.strokeStyle = pal.lightning;
      ctx.lineWidth = Math.max(1.5, w * 0.042);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.96;
      ctx.beginPath();
      ctx.moveTo(cx + w * 0.04, h * 0.51);
      ctx.lineTo(cx - w * 0.07, h * 0.68);
      ctx.lineTo(cx + w * 0.05, h * 0.68);
      ctx.lineTo(cx - w * 0.05, h * 0.85);
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'windy': {
      paintWatercolorCloud(
        ctx,
        cx - w * 0.08,
        cy - h * 0.12,
        w / 64,
        seed + 160,
        isDay ? 'light' : 'night',
        pal,
        { drawPencil: allowPencil, maxWashes: true }
      );
      for (let i = 0; i < 2; i++) {
        const y = h * (0.56 + i * 0.15);
        drawBrokenPencilPath(
          ctx,
          [
            { x: w * 0.18, y },
            { x: w * 0.48, y: y - 2.2 },
            { x: w * 0.76, y: y + 0.8 },
            { x: w * 0.82, y: y - 3.2 },
          ],
          seed + 162 + i,
          { color: pal.rain, width: 1.15, alpha: 0.78, breakProb: 0 }
        );
      }
      break;
    }

    case 'sunrise':
    case 'sunset': {
      const sunY = h * 0.62;
      paintOrganicBlob(ctx, cx, sunY, w * 0.3, h * 0.28, seed + 170, {
        fill: pal.sunHalo,
        glazes: 1,
        baseAlpha: 0.28,
        innerLift: false,
      });
      paintOrganicBlob(ctx, cx, sunY, w * 0.2, h * 0.2, seed + 172, {
        fill: condition === 'sunset' ? '#D97B55' : pal.sunCore,
        edgeColor: '#9E5338',
        glazes: 2,
        baseAlpha: 0.48,
        edgeAlpha: 0.32,
        innerLift: false,
      });
      // Erase below horizon cleanly to transparent alpha (NO opaque fillRect!)
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, h * 0.66, w, h * 0.34);
      ctx.restore();

      if (allowPencil) {
        drawBrokenPencilPath(
          ctx,
          [
            { x: w * 0.16, y: h * 0.66 },
            { x: w * 0.84, y: h * 0.66 },
          ],
          seed + 175,
          { color: pal.pencilInk, width: 1.0, alpha: 0.56, breakProb: 0 }
        );
      } else {
        ctx.save();
        ctx.strokeStyle = pal.cloudRim;
        ctx.lineWidth = 1.0;
        ctx.globalAlpha = 0.55;
        ctx.beginPath();
        ctx.moveTo(w * 0.18, h * 0.66);
        ctx.lineTo(w * 0.82, h * 0.66);
        ctx.stroke();
        ctx.restore();
      }
      break;
    }
  }
}

export function paintDetailStaticLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  symbol: DetailSymbolType,
  paperTone: TimeOfDayTone = 'day',
  visualSize = w
): void {
  const cx = w / 2;
  const cy = h / 2;
  const seed = hashString(`detail:${symbol}:${paperTone}`);
  const isDay = paperTone !== 'night';
  const pal = resolveScenePalette(isDay ? 0.5 : -0.4, isDay, 'clear');
  const allowPencil = visualSize >= 48;

  switch (symbol) {
    case 'humidity': {
      const dropPoly: Point2D[] = [
        { x: cx, y: h * 0.18 },
        { x: cx + w * 0.21, y: h * 0.56 },
        { x: cx + w * 0.17, y: h * 0.77 },
        { x: cx, y: h * 0.84 },
        { x: cx - w * 0.17, y: h * 0.77 },
        { x: cx - w * 0.21, y: h * 0.56 },
      ];
      paintWatercolorWash(ctx, dropPoly, seed, {
        fill: pal.rain,
        bleedColor: pal.skyMid,
        edgeColor: pal.cloudRim,
        glazes: 3,
        baseAlpha: 0.34,
        edgeAlpha: 0.34,
        edgeWidth: 1.0,
        roughness: 0.14,
      });
      break;
    }

    case 'precip': {
      paintForecastStaticLayer(ctx, w, h, 'lightRain', isDay, paperTone, 0.25, isDay ? 0.5 : -0.4, visualSize);
      break;
    }

    case 'aqi': {
      paintOrganicBlob(ctx, cx, cy, w * 0.26, h * 0.2, seed + 2, {
        fill: isDay ? P.sageMid : pal.cloudFill,
        bleedColor: pal.skyMid,
        edgeColor: isDay ? P.sageDeep : pal.cloudRim,
        glazes: 3,
        baseAlpha: 0.36,
        edgeAlpha: 0.28,
        edgeWidth: 1.0,
      });
      if (allowPencil) {
        drawBrokenPencilPath(
          ctx,
          [
            { x: cx - w * 0.24, y: cy + h * 0.16 },
            { x: cx, y: cy - h * 0.04 },
            { x: cx + w * 0.22, y: cy - h * 0.16 },
          ],
          seed + 8,
          { color: pal.pencilInk, width: 0.9, alpha: 0.5 }
        );
      }
      break;
    }

    case 'wind':
      paintForecastStaticLayer(ctx, w, h, 'windy', isDay, paperTone, 0.25, isDay ? 0.5 : -0.4, visualSize);
      break;

    case 'uv':
      paintForecastStaticLayer(ctx, w, h, 'clear', true, paperTone, 0.25, 0.5, visualSize);
      break;

    case 'sunrise':
      paintForecastStaticLayer(ctx, w, h, 'sunrise', true, paperTone, 0.25, 0.05, visualSize);
      break;

    case 'sunset':
      paintForecastStaticLayer(ctx, w, h, 'sunset', false, paperTone, 0.25, -0.02, visualSize);
      break;
  }
}

// Wide Landscape Horizon Banner (`horizon`) vs Compact Beside-Temperature Emblem Vignette (`hero`)
function paintStaticSceneBase(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: SceneState,
  variant: 'hero' | 'horizon'
): void {
  const condition = mapSceneToCondition(scene);
  const seed = hashString(quantizeSceneCacheKey(scene, variant));
  const pal = resolveScenePalette(scene.sunElevation, scene.isDay, condition);
  const showMoonInHero = !scene.isDay && scene.moonIlluminationPct >= 3;

  if (variant === 'hero') {
    // COMPACT CONDITION VIGNETTE BESIDE TEMPERATURE:
    // Emblem (sun / moon / stars / cloud / precip) + ONE dark tree silhouette, NOT a copy of wide banner!
    paintOrganicBlob(ctx, w * 0.5, h * 0.46, w * 0.36, h * 0.32, seed + 1, {
      fill: scene.isDay ? pal.skyMid : pal.skyTop,
      bleedColor: pal.skyHorizon,
      edgeColor: pal.cloudRim,
      glazes: 3,
      baseAlpha: scene.isDay ? 0.28 : 0.46,
      edgeAlpha: 0.16,
      edgeWidth: 1.0,
      innerLift: false,
    });

    // Subtle warm horizon hint at bottom of vignette sky
    paintOrganicBlob(ctx, w * 0.5, h * 0.66, w * 0.3, h * 0.14, seed + 2, {
      fill: pal.horizonWarm,
      glazes: 2,
      baseAlpha: scene.isDay ? 0.2 : 0.22,
      innerLift: false,
    });

    // Sun / Moon emblem (new moon illumination < 3% suppresses moon disc -> stars only!)
    if (scene.cloud < 0.85 && scene.precipType === 'none' && condition !== 'fog') {
      const emblemX = w * 0.42;
      const emblemY = h * 0.38;
      if (showMoonInHero) {
        const moonCanvas = paintIsolatedMoonSprite(
          15,
          scene.moonPhase,
          pal,
          seed + 10,
          false,
          true
        );
        if (moonCanvas) {
          ctx.drawImage(
            moonCanvas,
            emblemX - moonCanvas.width / 2,
            emblemY - moonCanvas.height / 2
          );
        }
      } else if (scene.isDay) {
        paintStackedGlowWashes(ctx, emblemX, emblemY, 15, pal.sunHalo, pal.cloudRim, seed + 10, 0.15);
        paintOrganicBlob(ctx, emblemX, emblemY, 11, 11, seed + 14, {
          fill: pal.sunCore,
          edgeColor: '#C9A449',
          glazes: 2,
          baseAlpha: 0.52,
          edgeAlpha: 0.32,
          innerLift: false,
        });
      }
    }

    // Night dropped-splash stars in vignette (always visible when clear/partly cloudy at night, especially new moon!)
    if (!scene.isDay && scene.cloud < 0.85) {
      const starPositions = [
        { x: w * 0.25, y: h * 0.26, r: 1.4 },
        { x: w * 0.62, y: h * 0.24, r: 1.1 },
        { x: w * 0.36, y: h * 0.21, r: 0.9 },
        { x: w * 0.72, y: h * 0.37, r: 1.2 },
      ];
      starPositions.forEach((st, idx) => {
        paintSplashStar(ctx, st.x, st.y, st.r, pal.moonCream, 0.88, seed + 50 + idx);
      });
    }

    // Condition emblem cloud if cloudy/rain/storm
    if (scene.cloud >= 0.1 && condition !== 'fog') {
      const tone: CloudWashTone =
        scene.precipType === 'storm' || condition === 'heavyRain'
          ? 'storm'
          : !scene.isDay
            ? 'night'
            : scene.cloud >= 0.7
              ? 'mid'
              : 'light';
      paintWatercolorCloud(ctx, w * 0.48, h * 0.43, 1.35, seed + 25, tone, pal, {
        drawPencil: false,
      });
    }

    // Small tucked hillside tuft & SINGLE simple dark tree silhouette on the right
    paintWatercolorWash(
      ctx,
      [
        { x: w * 0.18, y: h * 0.83 },
        { x: w * 0.54, y: h * 0.74 },
        { x: w * 0.84, y: h * 0.78 },
        { x: w * 0.8, y: h * 0.89 },
        { x: w * 0.24, y: h * 0.89 },
      ],
      seed + 35,
      {
        fill: pal.nearHill,
        edgeColor: pal.trees,
        glazes: 3,
        baseAlpha: scene.isDay ? 0.38 : 0.62,
        edgeAlpha: 0.3,
        edgeWidth: 1.0,
        roughness: 0.2,
        innerLift: false,
      }
    );
    drawBrokenPencilPath(
      ctx,
      [
        { x: w * 0.2, y: h * 0.82 },
        { x: w * 0.55, y: h * 0.735 },
        { x: w * 0.82, y: h * 0.78 },
      ],
      seed + 36,
      { color: pal.pencilInk, width: 0.85, alpha: 0.45 }
    );
    paintSimpleTreeSilhouette(ctx, w * 0.72, h * 0.77, 22, 10, 8, pal, seed + 40, 0, true);

    applyRaggedDeckleEdge(ctx, w, h, seed + 90, 0.08, 0.09);
    return;
  }

  // WIDE PANORAMIC LANDSCAPE BANNER (`horizon`):
  // 1. Sky Wash Gradient made of 3–4 overlapping horizontal washes (skyTop -> skyMid -> skyHorizon + warm horizon)
  const skyBands = [
    { cx: w * 0.5, cy: h * 0.24, rx: w * 0.47, ry: h * 0.21, fill: pal.skyTop, edge: pal.cloudRim, alpha: scene.isDay ? 0.38 : 0.72 },
    { cx: w * 0.46, cy: h * 0.39, rx: w * 0.48, ry: h * 0.22, fill: pal.skyMid, edge: pal.skyTop, alpha: scene.isDay ? 0.32 : 0.62 },
    { cx: w * 0.53, cy: h * 0.55, rx: w * 0.47, ry: h * 0.2, fill: pal.skyHorizon, edge: pal.skyMid, alpha: scene.isDay ? 0.3 : 0.56 },
    { cx: w * 0.52, cy: h * 0.63, rx: w * 0.44, ry: h * 0.14, fill: pal.horizonWarm, edge: undefined, alpha: scene.isDay ? 0.22 : 0.34 },
  ];
  skyBands.forEach((b, idx) => {
    paintOrganicBlob(ctx, b.cx, b.cy, b.rx, b.ry, seed + idx * 7 + 1, {
      fill: b.fill,
      edgeColor: b.edge,
      glazes: 2,
      baseAlpha: b.alpha,
      edgeAlpha: 0.12,
      edgeWidth: 1.1,
      roughness: 0.22,
      subdivisions: 2,
      innerLift: false,
      splashes: idx === 1 ? 3 : 0,
    });
  });

  // 2. Moon / Sun / Static Night Splash Stars
  if (!scene.isDay && scene.cloud < 0.88 && condition !== 'fog') {
    const baseStars = [
      { x: w * 0.14, y: h * 0.24, r: 1.3 },
      { x: w * 0.26, y: h * 0.17, r: 1.0 },
      { x: w * 0.42, y: h * 0.28, r: 1.1 },
      { x: w * 0.56, y: h * 0.19, r: 1.4 },
      { x: w * 0.85, y: h * 0.22, r: 1.2 },
      { x: w * 0.9, y: h * 0.34, r: 1.0 },
    ];
    baseStars.forEach((st, idx) => {
      paintSplashStar(ctx, st.x, st.y, st.r, pal.moonCream, 0.72, seed + 120 + idx);
    });
  }

  if (scene.cloud < 0.82 && scene.precipType === 'none' && condition !== 'fog') {
    const sunNorm = Math.max(0, Math.min(1, scene.sunElevation));
    const orbX = w * 0.68;
    const orbY =
      condition === 'sunrise' || condition === 'sunset'
        ? h * 0.56
        : scene.isDay
          ? h * (0.44 - sunNorm * 0.18)
          : h * 0.3;

    if (showMoonInHero) {
      const moonCanvas = paintIsolatedMoonSprite(
        20,
        scene.moonPhase,
        pal,
        seed + 25,
        false,
        true
      );
      if (moonCanvas) {
        ctx.drawImage(moonCanvas, orbX - moonCanvas.width / 2, orbY - moonCanvas.height / 2);
      }
    } else if (scene.isDay) {
      paintStackedGlowWashes(ctx, orbX, orbY, 22, pal.sunHalo, pal.horizonWarm, seed + 25, 0.16);
      paintOrganicBlob(ctx, orbX, orbY, 16, 16, seed + 29, {
        fill: pal.sunCore,
        edgeColor: '#C9A449',
        glazes: 3,
        baseAlpha: 0.46,
        edgeAlpha: 0.28,
        innerLift: false,
      });
    }
  }

  // 3. One distant pale hill (pal.farHill, #3C4A66 at night)
  const farHillPoly: Point2D[] = [
    { x: w * 0.04, y: h * 0.82 },
    { x: w * 0.22, y: h * 0.61 },
    { x: w * 0.48, y: h * 0.68 },
    { x: w * 0.72, y: h * 0.58 },
    { x: w * 0.94, y: h * 0.71 },
    { x: w * 0.93, y: h * 0.9 },
    { x: w * 0.06, y: h * 0.9 },
  ];
  paintWatercolorWash(ctx, farHillPoly, seed + 40, {
    fill: pal.farHill,
    bleedColor: pal.skyHorizon,
    edgeColor: pal.cloudRim,
    glazes: 3,
    baseAlpha: scene.isDay ? 0.36 : 0.78,
    edgeAlpha: 0.28,
    edgeWidth: 1.1,
    roughness: 0.2,
    innerLift: true,
    splashes: 2,
  });
  drawBrokenPencilPath(
    ctx,
    [
      { x: w * 0.07, y: h * 0.79 },
      { x: w * 0.23, y: h * 0.605 },
      { x: w * 0.49, y: h * 0.685 },
      { x: w * 0.725, y: h * 0.58 },
      { x: w * 0.92, y: h * 0.70 },
    ],
    seed + 42,
    { color: pal.pencilInk, width: 0.85, alpha: 0.36 }
  );

  // 4. One nearer richer hill (pal.nearHill, #2F4452 at night)
  const nearHillPoly: Point2D[] = [
    { x: w * 0.05, y: h * 0.87 },
    { x: w * 0.29, y: h * 0.73 },
    { x: w * 0.56, y: h * 0.78 },
    { x: w * 0.83, y: h * 0.67 },
    { x: w * 0.96, y: h * 0.8 },
    { x: w * 0.93, y: h * 0.94 },
    { x: w * 0.08, y: h * 0.94 },
  ];
  paintWatercolorWash(ctx, nearHillPoly, seed + 50, {
    fill: pal.nearHill,
    bleedColor: pal.farHill,
    edgeColor: pal.trees,
    glazes: 4,
    baseAlpha: scene.isDay ? 0.42 : 0.86,
    edgeAlpha: 0.34,
    edgeWidth: 1.25,
    roughness: 0.18,
    innerLift: false,
    splashes: 3,
  });
  drawBrokenPencilPath(
    ctx,
    [
      { x: w * 0.07, y: h * 0.86 },
      { x: w * 0.29, y: h * 0.722 },
      { x: w * 0.56, y: h * 0.782 },
      { x: w * 0.83, y: h * 0.665 },
      { x: w * 0.94, y: h * 0.79 },
    ],
    seed + 52,
    { color: pal.pencilInk, width: 1.0, alpha: 0.52 }
  );

  // 5. 3 Dark simple tree silhouettes with thin trunks (pal.trees, #26363A at night)
  const horizonTrees = [
    { x: w * 0.78, y: h * 0.7, h: 24, rx: 10, ry: 7.5 },
    { x: w * 0.825, y: h * 0.685, h: 31, rx: 12.5, ry: 9.5 },
    { x: w * 0.868, y: h * 0.715, h: 20, rx: 8.5, ry: 7 },
  ];
  horizonTrees.forEach((tr, idx) => {
    paintSimpleTreeSilhouette(ctx, tr.x, tr.y, tr.h, tr.rx, tr.ry, pal, seed + 60 + idx * 11, 0, true);
  });

  // 6. Ragged deckle edge mask fading organically into page background
  applyRaggedDeckleEdge(ctx, w, h, seed + 95, 0.04, 0.065);
}

function paintCloudWashSprite(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  variantIndex: number,
  tone: CloudWashTone,
  pal: ResolvedScenePalette
): void {
  const seed = hashString(`cloud-wash-sprite:${tone}:${pal.cloudFill}:${variantIndex}`);
  const fill = tone === 'storm' ? pal.cloudRim : pal.cloudFill;
  const edge = tone === 'storm' ? pal.trees : pal.cloudRim;

  const lobes: Array<{ cx: number; cy: number; rx: number; ry: number; bleed?: boolean }> =
    variantIndex % 3 === 0
      ? [
          { cx: w * 0.31, cy: h * 0.55, rx: w * 0.15, ry: h * 0.19 },
          { cx: w * 0.49, cy: h * 0.48, rx: w * 0.19, ry: h * 0.21, bleed: true },
          { cx: w * 0.66, cy: h * 0.53, rx: w * 0.16, ry: h * 0.19 },
          { cx: w * 0.77, cy: h * 0.58, rx: w * 0.1, ry: h * 0.14 },
        ]
      : variantIndex % 3 === 1
        ? [
            { cx: w * 0.24, cy: h * 0.56, rx: w * 0.12, ry: h * 0.16 },
            { cx: w * 0.42, cy: h * 0.49, rx: w * 0.18, ry: h * 0.21, bleed: true },
            { cx: w * 0.61, cy: h * 0.49, rx: w * 0.17, ry: h * 0.21 },
            { cx: w * 0.76, cy: h * 0.56, rx: w * 0.12, ry: h * 0.16 },
          ]
        : [
            { cx: w * 0.26, cy: h * 0.55, rx: w * 0.14, ry: h * 0.18 },
            { cx: w * 0.46, cy: h * 0.5, rx: w * 0.19, ry: h * 0.2, bleed: true },
            { cx: w * 0.64, cy: h * 0.49, rx: w * 0.16, ry: h * 0.21 },
            { cx: w * 0.77, cy: h * 0.57, rx: w * 0.11, ry: h * 0.15 },
          ];

  lobes.forEach((lobe, idx) => {
    paintOrganicBlob(ctx, lobe.cx, lobe.cy, lobe.rx, lobe.ry, seed + idx * 13, {
      fill,
      bleedColor: lobe.bleed ? pal.skyMid : undefined,
      edgeColor: edge,
      glazes: 3,
      baseAlpha: tone === 'night' ? 0.42 : 0.28,
      edgeAlpha: tone === 'night' ? 0.34 : 0.2,
      edgeWidth: 1.0,
      roughness: 0.2,
      subdivisions: 2,
      innerLift: false,
    });
  });

  // Unpainted crown highlight reserve
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const rng = createSeededRng(seed + 77);
  const crown = subdividePolygon(
    makeEllipsePolygon(w * 0.48, h * 0.4, w * 0.17, h * 0.1, 8, rng, 0.16),
    2,
    0.18,
    rng
  );
  traceClosedPath(ctx, crown);
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.restore();
}

function paintSunGlowSprite(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  condition: WatercolorCondition,
  scene: SceneState
): void {
  const pal = resolveScenePalette(scene.sunElevation, scene.isDay, condition);
  const haloColor = scene.isDay ? pal.sunHalo : pal.moonHalo;
  const rimColor = scene.isDay ? pal.horizonWarm : pal.cloudRim;
  paintStackedGlowWashes(
    ctx,
    w / 2,
    h / 2,
    w * 0.2,
    haloColor,
    rimColor,
    hashString(`glow:${condition}:${scene.isDay}`),
    scene.isDay ? 0.16 : 0.14
  );
}

function paintPrecipTile(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: SceneState,
  variant: 'hero' | 'horizon'
): void {
  const pal = resolveScenePalette(scene.sunElevation, scene.isDay, mapSceneToCondition(scene));
  const rng = createSeededRng(hashString(`precip:${scene.precipType}:${variant}:${scene.isDay}`));

  if (scene.precipType === 'snow') {
    const count = variant === 'horizon' ? 22 : 12;
    for (let i = 0; i < count; i++) {
      const fx = w * (0.14 + rng() * 0.72);
      const fy = 6 + rng() * Math.max(8, h - 18);
      const fr = i % 3 === 0 ? 2.3 : 1.6;
      paintSplashStar(ctx, fx, fy, fr, pal.moonCream, 0.85, 800 + i);
    }
    return;
  }

  const count =
    variant === 'horizon'
      ? scene.precipIntensity >= 0.6 ? 26 : 14
      : scene.precipIntensity >= 0.6 ? 14 : 8;
  const len = scene.precipIntensity <= 0.3 ? 7 : 13;
  for (let i = 0; i < count; i++) {
    const x = w * (0.14 + rng() * 0.72);
    const y = 4 + rng() * Math.max(8, h - len - 8);
    paintRainDrop(ctx, x, y, len, pal.rain, scene.precipIntensity <= 0.3 ? 0.9 : 1.15, 0.45 + rng() * 0.28);
  }
}

function paintTwinkleStarGroup(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  groupIdx: number,
  pal: ResolvedScenePalette,
  variant: 'hero' | 'horizon'
): void {
  const rng = createSeededRng(hashString(`twinkle:${variant}:${groupIdx}`));
  const count = variant === 'horizon' ? 6 : 2;
  for (let i = 0; i < count; i++) {
    const sx = w * (0.12 + rng() * 0.76);
    const sy = h * (0.14 + rng() * 0.36);
    const sr = 0.9 + rng() * 0.8;
    paintSplashStar(ctx, sx, sy, sr, pal.moonCream, 0.92, 9100 + groupIdx * 31 + i);
  }
}

export const SCENE_BUNDLE_CACHE_BUDGET_BYTES = 24 * 1024 * 1024;
export const LOW_MEMORY_BUNDLE_BUDGET_BYTES = 16 * 1024 * 1024;

export interface DeviceCapabilityLike {
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

export function isLowMemoryDevice(
  nav: DeviceCapabilityLike | undefined =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as DeviceCapabilityLike)
      : undefined
): boolean {
  if (!nav) return false;
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) {
    return true;
  }
  if (
    typeof nav.hardwareConcurrency === 'number' &&
    nav.hardwareConcurrency > 0 &&
    nav.hardwareConcurrency <= 4
  ) {
    return true;
  }
  return false;
}

export function getHeroMaxDpr(
  artV2 = FLAGS.artV2,
  nav?: DeviceCapabilityLike
): number {
  return artV2 && isLowMemoryDevice(nav) ? 1.5 : 2;
}

export function getSceneBundleBudgetBytes(
  artV2 = FLAGS.artV2,
  nav?: DeviceCapabilityLike
): number {
  return artV2 && isLowMemoryDevice(nav)
    ? LOW_MEMORY_BUNDLE_BUDGET_BYTES
    : SCENE_BUNDLE_CACHE_BUDGET_BYTES;
}

export function releaseSceneBundleMemory(bundle: SceneSpriteBundle | null | undefined): void {
  if (!bundle) return;
  releaseCanvasMemory(bundle.staticBase);
  releaseCanvasMemory(bundle.treeSwaySheet);
  releaseCanvasMemory(bundle.sunGlowSprite);
  releaseCanvasMemory(bundle.mistSprite);
  releaseCanvasMemory(bundle.precipTile);
  releaseCanvasMemory(bundle.lightningSprite);
  releaseCanvasMemory(bundle.leafSprite);
  for (const c of bundle.cloudSprites) {
    releaseCanvasMemory(c);
  }
  if (bundle.starSprites) {
    for (const c of bundle.starSprites) {
      releaseCanvasMemory(c);
    }
  }
}

interface CachedBundleEntry {
  bundle: SceneSpriteBundle;
  bytes: number;
}

const sceneBundleCache = new Map<string, CachedBundleEntry>();
let sceneBundleCacheBytes = 0;

function estimateCanvasBytes(canvas: HTMLCanvasElement | null | undefined): number {
  if (!canvas) return 0;
  const w = typeof canvas.width === 'number' ? canvas.width : 0;
  const h = typeof canvas.height === 'number' ? canvas.height : 0;
  return Math.max(0, w * h * 4);
}

export function estimateBundleBytes(bundle: SceneSpriteBundle): number {
  let bytes = 0;
  bytes += estimateCanvasBytes(bundle.staticBase);
  bytes += estimateCanvasBytes(bundle.treeSwaySheet);
  bytes += estimateCanvasBytes(bundle.sunGlowSprite);
  bytes += estimateCanvasBytes(bundle.mistSprite);
  bytes += estimateCanvasBytes(bundle.precipTile);
  bytes += estimateCanvasBytes(bundle.lightningSprite);
  bytes += estimateCanvasBytes(bundle.leafSprite);
  for (const c of bundle.cloudSprites) {
    bytes += estimateCanvasBytes(c);
  }
  if (bundle.starSprites) {
    for (const c of bundle.starSprites) {
      bytes += estimateCanvasBytes(c);
    }
  }
  if (bytes > 0) return bytes;
  const fallbackDpr = Math.min(bundle.dpr || 1, 2);
  return Math.max(0, Math.round(bundle.width * bundle.height * fallbackDpr * fallbackDpr * 4));
}

export function getSceneBundleCacheStats(): {
  entries: number;
  bytes: number;
  estimatedMb: number;
  budgetMb: number;
  staticEntries: number;
  staticBytes: number;
  totalEstimatedMb: number;
} {
  let staticBytes = 0;
  for (const c of staticLayerCache.values()) {
    staticBytes += estimateCanvasBytes(c);
  }
  const budgetBytes = getSceneBundleBudgetBytes();
  const totalBytes = sceneBundleCacheBytes + staticBytes;
  return {
    entries: sceneBundleCache.size,
    bytes: sceneBundleCacheBytes,
    estimatedMb: Number((sceneBundleCacheBytes / (1024 * 1024)).toFixed(2)),
    budgetMb: Number((budgetBytes / (1024 * 1024)).toFixed(0)),
    staticEntries: staticLayerCache.size,
    staticBytes,
    totalEstimatedMb: Number((totalBytes / (1024 * 1024)).toFixed(2)),
  };
}

export function createSceneBundleLruStore(
  budgetBytes = getSceneBundleBudgetBytes(),
  options?: { releaseOnEvict?: boolean }
) {
  const store = new Map<string, CachedBundleEntry>();
  let totalBytes = 0;
  let evictionCount = 0;
  const releaseOnEvict = options?.releaseOnEvict ?? true;

  const get = (key: string): SceneSpriteBundle | undefined => {
    const existing = store.get(key);
    if (!existing) return undefined;
    // True LRU: re-insert on hit
    store.delete(key);
    store.set(key, existing);
    return existing.bundle;
  };

  const set = (key: string, bundle: SceneSpriteBundle): number => {
    const bytes = estimateBundleBytes(bundle);
    const prev = store.get(key);
    if (prev) {
      totalBytes = Math.max(0, totalBytes - prev.bytes);
      store.delete(key);
    }
    store.set(key, { bundle, bytes });
    totalBytes += bytes;

    while (totalBytes > budgetBytes && store.size > 1) {
      const oldestKey = store.keys().next().value;
      if (!oldestKey) break;
      const oldest = store.get(oldestKey);
      store.delete(oldestKey);
      if (oldest) {
        totalBytes = Math.max(0, totalBytes - oldest.bytes);
        evictionCount += 1;
        if (releaseOnEvict) {
          releaseSceneBundleMemory(oldest.bundle);
        }
      }
    }
    return totalBytes;
  };

  const keys = (): string[] => Array.from(store.keys());
  const stats = () => ({
    entries: store.size,
    bytes: totalBytes,
    estimatedMb: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    evictions: evictionCount,
  });

  return { get, set, keys, stats };
}

export interface SceneBundleBuildOptions {
  priority?: PaintPriority;
  isPrewarm?: boolean;
  isCurrent?: () => boolean;
  queue?: ReturnType<typeof createPaintQueue>;
  artV2Override?: boolean;
  stageAOnly?: boolean;
}

export interface StagedLayerTask {
  label: string;
  paint: () => void;
}

interface StagedBundleControl {
  key: string;
  token: number;
  cancelled: boolean;
  remainingTasks: number;
  cancelJobs: Array<() => void>;
  completeListeners: Set<() => void>;
}

const MAX_PREWARMED_BUNDLES = 2;
const prewarmedBundleKeys: string[] = [];
const stagedBundleControls = new WeakMap<SceneSpriteBundle, StagedBundleControl>();

function removePrewarmKey(key: string): void {
  const idx = prewarmedBundleKeys.indexOf(key);
  if (idx >= 0) {
    prewarmedBundleKeys.splice(idx, 1);
  }
}

export function cancelSceneBundleBuild(
  bundle: SceneSpriteBundle | null | undefined
): void {
  if (!bundle) return;
  const ctrl = stagedBundleControls.get(bundle);
  if (!ctrl || ctrl.cancelled) return;
  ctrl.cancelled = true;
  ctrl.token += 1;
  bundle.buildToken = ctrl.token;
  for (const cancelFn of ctrl.cancelJobs) {
    cancelFn();
  }
  ctrl.cancelJobs.length = 0;
  ctrl.completeListeners.clear();
}

export function onSceneBundleComplete(
  bundle: SceneSpriteBundle,
  cb: () => void
): () => void {
  if (bundle.complete !== false) {
    cb();
    return () => undefined;
  }
  const ctrl = stagedBundleControls.get(bundle);
  if (!ctrl) {
    cb();
    return () => undefined;
  }
  ctrl.completeListeners.add(cb);
  return () => {
    ctrl.completeListeners.delete(cb);
  };
}

function evictCachedSceneBundleKey(key: string): void {
  const existing = sceneBundleCache.get(key);
  if (!existing) return;
  sceneBundleCache.delete(key);
  sceneBundleCacheBytes = Math.max(0, sceneBundleCacheBytes - existing.bytes);
  removePrewarmKey(key);
  cancelSceneBundleBuild(existing.bundle);
  releaseSceneBundleMemory(existing.bundle);
  recordCacheEviction(1);
}

function enforceSceneBundleBudget(protectedKey?: string): void {
  const budgetBytes = getSceneBundleBudgetBytes();
  while (sceneBundleCacheBytes > budgetBytes && sceneBundleCache.size > 1) {
    let victimKey: string | undefined;
    for (const candidateKey of sceneBundleCache.keys()) {
      if (candidateKey !== protectedKey) {
        victimKey = candidateKey;
        break;
      }
    }
    if (!victimKey) break;
    evictCachedSceneBundleKey(victimKey);
  }
}

function refreshSceneBundleBytes(
  key: string,
  expectedBundle: SceneSpriteBundle
): void {
  const entry = sceneBundleCache.get(key);
  if (!entry || entry.bundle !== expectedBundle) return;
  const nextBytes = estimateBundleBytes(expectedBundle);
  sceneBundleCacheBytes =
    Math.max(0, sceneBundleCacheBytes - entry.bytes) + nextBytes;
  entry.bytes = nextBytes;
  enforceSceneBundleBudget(key);
}

/**
 * Pure/testable staged layer runner that binds a generation token to a bundle,
 * prevents stale jobs from mutating superseded/cancelled bundles, and fires completion
 * callbacks once all staged tasks finish.
 */
export function scheduleStagedBundleTasks(
  bundle: SceneSpriteBundle,
  tasks: StagedLayerTask[],
  options?: {
    queue?: ReturnType<typeof createPaintQueue>;
    priority?: PaintPriority;
    isCurrent?: () => boolean;
    onLayerApplied?: () => void;
    onAllComplete?: () => void;
  }
): () => void {
  const existingCtrl = stagedBundleControls.get(bundle);
  const nextToken = (existingCtrl?.token ?? bundle.buildToken ?? 0) + 1;
  if (existingCtrl) {
    cancelSceneBundleBuild(bundle);
  }

  const ctrl: StagedBundleControl = {
    key: bundle.key,
    token: nextToken,
    cancelled: false,
    remainingTasks: tasks.length,
    cancelJobs: [],
    completeListeners: new Set(),
  };
  bundle.buildToken = nextToken;
  bundle.complete = tasks.length === 0;
  stagedBundleControls.set(bundle, ctrl);

  if (tasks.length === 0) {
    options?.onAllComplete?.();
    return () => cancelSceneBundleBuild(bundle);
  }

  const targetQueue = options?.queue ?? paintQueue;
  const priority = options?.priority ?? 'visible';
  const expectedToken = nextToken;

  for (const task of tasks) {
    const cancelJob = targetQueue.enqueue({
      key: `${bundle.key}:layer:${task.label}`,
      priority,
      token: expectedToken,
      isCurrent: () => {
        if (ctrl.cancelled || ctrl.token !== expectedToken) return false;
        if (options?.isCurrent && !options.isCurrent()) return false;
        return true;
      },
      job: () => {
        if (ctrl.cancelled || ctrl.token !== expectedToken) return;
        measurePaintWithMarks('hero', `${bundle.key}:${task.label}`, () => {
          safeRun(
            () => task.paint(),
            (err) => {
              const msg = err instanceof Error ? err.message : String(err);
              logDiagnostic('art', 'error', `Katman boyama hatası (${task.label})`, msg);
            }
          );
        });
        if (ctrl.cancelled || ctrl.token !== expectedToken) return;
        options?.onLayerApplied?.();
        ctrl.remainingTasks -= 1;
        if (ctrl.remainingTasks <= 0) {
          bundle.complete = true;
          options?.onAllComplete?.();
          const listeners = Array.from(ctrl.completeListeners);
          ctrl.completeListeners.clear();
          for (const listener of listeners) {
            listener();
          }
        }
      },
    });
    ctrl.cancelJobs.push(cancelJob);
  }

  return () => cancelSceneBundleBuild(bundle);
}

function buildDynamicLayerTasks(
  bundle: SceneSpriteBundle,
  scene: SceneState,
  width: number,
  height: number,
  safeDpr: number,
  variant: 'hero' | 'horizon',
  condition: WatercolorCondition,
  pal: ResolvedScenePalette
): StagedLayerTask[] {
  const tasks: StagedLayerTask[] = [];

  const showMoonGlow = !scene.isDay && scene.moonIlluminationPct >= 3;
  const showSunGlow = scene.isDay;
  const showGlow =
    (showSunGlow || showMoonGlow) &&
    scene.cloud < 0.82 &&
    scene.precipType === 'none' &&
    condition !== 'fog';
  if (showGlow) {
    const glowDiam = variant === 'horizon' ? 160 : 84;
    tasks.push({
      label: 'sunGlowSprite',
      paint: () => {
        bundle.sunGlowSprite = makeOffscreenCanvas(
          glowDiam,
          glowDiam,
          safeDpr,
          (c, gw, gh) => paintSunGlowSprite(c, gw, gh, condition, scene),
          true,
          'sunGlowSprite'
        );
      },
    });
  }

  if (!scene.isDay && scene.cloud < 0.88 && condition !== 'fog') {
    for (let g = 0; g < 2; g++) {
      const groupIdx = g;
      tasks.push({
        label: `starSprite:${groupIdx}`,
        paint: () => {
          const sCanvas = makeOffscreenCanvas(
            width,
            height,
            safeDpr,
            (c, sw, sh) => paintTwinkleStarGroup(c, sw, sh, groupIdx, pal, variant),
            true,
            `starSprite:${groupIdx}`
          );
          if (sCanvas) {
            if (!bundle.starSprites) bundle.starSprites = [];
            bundle.starSprites.push(sCanvas);
          }
        },
      });
    }
  }

  if (scene.cloud >= 0.1 && condition !== 'fog') {
    const cloudTone: CloudWashTone =
      scene.precipType === 'storm' || condition === 'heavyRain'
        ? 'storm'
        : !scene.isDay
          ? 'night'
          : scene.cloud > 0.65
            ? 'mid'
            : 'light';
    const rawBands: SceneCloudBand[] =
      variant === 'horizon'
        ? scene.cloud < 0.35
          ? [
              { yFrac: 0.25, w: 210, h: 68, cyclesPerLoop: 1, phaseOffset: 0.12, alphaScale: 0.64 },
              { yFrac: 0.37, w: 250, h: 74, cyclesPerLoop: 1, phaseOffset: 0.56, alphaScale: 0.56 },
            ]
          : [
              { yFrac: 0.18, w: 220, h: 68, cyclesPerLoop: 1, phaseOffset: 0.08, alphaScale: 0.66 },
              { yFrac: 0.29, w: 280, h: 84, cyclesPerLoop: 1, phaseOffset: 0.39, alphaScale: 0.8 },
              { yFrac: 0.4, w: 255, h: 78, cyclesPerLoop: 1, phaseOffset: 0.67, alphaScale: 0.7 },
            ]
        : [
            { yFrac: 0.28, w: 88, h: 32, cyclesPerLoop: 1, phaseOffset: 0.15, alphaScale: 0.66 },
            { yFrac: 0.41, w: 96, h: 36, cyclesPerLoop: 1, phaseOffset: 0.62, alphaScale: 0.6 },
          ];

    rawBands.forEach((band, idx) => {
      tasks.push({
        label: `cloudSprite:${idx}`,
        paint: () => {
          const sprite = makeOffscreenCanvas(
            band.w,
            band.h,
            safeDpr,
            (c, sw, sh) => paintCloudWashSprite(c, sw, sh, idx, cloudTone, pal),
            true,
            `cloudSprite:${idx}`
          );
          if (sprite) {
            bundle.cloudBands.push(band);
            bundle.cloudSprites.push(sprite);
          }
        },
      });
    });
  }

  if (condition === 'fog' || condition === 'drizzle' || condition === 'lightRain') {
    const { width: mistW, height: mistH } = getMistSpriteDimensions(width, variant);
    tasks.push({
      label: 'mistSprite',
      paint: () => {
        bundle.mistSprite = makeOffscreenCanvas(
          mistW,
          mistH,
          safeDpr,
          (c, mw, mh) => {
            paintOrganicBlob(c, mw / 2, mh / 2, mw * 0.28, mh * 0.18, 991, {
              fill: pal.skyHorizon,
              bleedColor: pal.farHill,
              glazes: 2,
              baseAlpha: 0.24,
              roughness: 0.1,
              subdivisions: 2,
              innerLift: false,
            });
          },
          true,
          'mistSprite'
        );
      },
    });
  }

  if (scene.precipType !== 'none') {
    tasks.push({
      label: 'precipTile',
      paint: () => {
        bundle.precipTile = makeOffscreenCanvas(
          width,
          height,
          safeDpr,
          (c, pw, ph) => paintPrecipTile(c, pw, ph, scene, variant),
          true,
          'precipTile'
        );
      },
    });
  }

  if (scene.precipType === 'storm') {
    tasks.push({
      label: 'lightningSprite',
      paint: () => {
        bundle.lightningSprite = makeOffscreenCanvas(
          150,
          84,
          safeDpr,
          (c, lw, lh) => {
            paintOrganicBlob(c, lw / 2, lh / 2, lw * 0.3, lh * 0.24, 712, {
              fill: pal.lightning,
              glazes: 2,
              baseAlpha: 0.36,
              roughness: 0.2,
              subdivisions: 2,
              innerLift: false,
            });
          },
          true,
          'lightningSprite'
        );
      },
    });
  }

  if (variant === 'horizon' && scene.wind >= 22) {
    tasks.push({
      label: 'leafSprite',
      paint: () => {
        bundle.leafSprite = makeOffscreenCanvas(
          16,
          12,
          safeDpr,
          (c) => {
            paintOrganicBlob(c, 8, 6, 3.2, 1.4, 315, {
              fill: pal.trees,
              glazes: 2,
              baseAlpha: 0.48,
              roughness: 0.16,
              subdivisions: 2,
              innerLift: false,
            });
          },
          true,
          'leafSprite'
        );
      },
    });
  }

  if (variant === 'hero') {
    tasks.push({
      label: 'treeSwaySheet',
      paint: () => {
        bundle.treeSwaySheet = makeOffscreenCanvas(
          width * SWAY_FRAMES,
          height,
          safeDpr,
          (c) => {
            const seed = hashString(`vignette-tree:${condition}:${scene.paperTone}`);
            const windAmp = 0.9 + Math.min(scene.wind, 50) / 18;
            for (let f = 0; f < SWAY_FRAMES; f++) {
              const lean = Math.sin((f / SWAY_FRAMES) * Math.PI * 2) * windAmp;
              c.save();
              c.translate(f * width, 0);
              if (width > SPRITE_SAFE_MARGIN_PX * 2 && height > SPRITE_SAFE_MARGIN_PX * 2) {
                c.beginPath();
                c.rect(
                  SPRITE_SAFE_MARGIN_PX,
                  SPRITE_SAFE_MARGIN_PX,
                  width - SPRITE_SAFE_MARGIN_PX * 2,
                  height - SPRITE_SAFE_MARGIN_PX * 2
                );
                c.clip();
              }
              paintSimpleTreeSilhouette(
                c,
                width * 0.72,
                height * 0.77,
                22,
                10,
                8,
                pal,
                seed + 40,
                lean,
                false
              );
              c.restore();
            }
          },
          true,
          'treeSwaySheet'
        );
      },
    });
  }

  return tasks;
}

export function getCachedSceneBundleIfPresent(
  scene: SceneState,
  width: number,
  height: number,
  dpr: number,
  variant: 'hero' | 'horizon',
  artV2Override?: boolean
): SceneSpriteBundle | null {
  if (typeof document === 'undefined') return null;
  const useArtV2 = artV2Override ?? FLAGS.artV2;
  const safeDpr = Math.min(dpr || 1, getHeroMaxDpr(useArtV2));
  const key = quantizeSceneCacheKey(scene, `${variant}:${width}x${height}:dpr${safeDpr}`);
  const existing = sceneBundleCache.get(key);
  if (!existing) return null;
  const existingCtrl = stagedBundleControls.get(existing.bundle);
  if (useArtV2 && !existing.bundle.complete && existingCtrl?.cancelled) {
    return null;
  }
  if (!existing.bundle.staticBase || existing.bundle.staticBase.width <= 0) {
    return null;
  }
  sceneBundleCache.delete(key);
  sceneBundleCache.set(key, existing);
  recordCacheLookup(true);
  return existing.bundle;
}

export function getOrCreateSceneLayerBundle(
  scene: SceneState,
  width: number,
  height: number,
  dpr: number,
  variant: 'hero' | 'horizon',
  options?: SceneBundleBuildOptions
): SceneSpriteBundle | null {
  if (typeof document === 'undefined') return null;
  const useArtV2 = options?.artV2Override ?? FLAGS.artV2;
  const safeDpr = Math.min(dpr || 1, getHeroMaxDpr(useArtV2));
  const key = quantizeSceneCacheKey(scene, `${variant}:${width}x${height}:dpr${safeDpr}`);
  const existing = sceneBundleCache.get(key);
  if (existing) {
    const existingCtrl = stagedBundleControls.get(existing.bundle);
    const isCancelledStaged =
      useArtV2 && !existing.bundle.complete && existingCtrl?.cancelled;
    const isUpgradableStageA =
      !options?.stageAOnly &&
      existing.bundle.complete === false &&
      !existingCtrl;
    if (isCancelledStaged || isUpgradableStageA) {
      // Replace incomplete cancelled or Stage-A-only bundle with requested build
      evictCachedSceneBundleKey(key);
    } else {
      // True LRU: re-insert at MRU end on hit
      sceneBundleCache.delete(key);
      sceneBundleCache.set(key, existing);
      if (!options?.isPrewarm && existing.bundle.isPrewarm) {
        existing.bundle.isPrewarm = false;
        removePrewarmKey(key);
      }
      recordCacheLookup(true);
      return existing.bundle;
    }
  }

  recordCacheLookup(false);
  const condition = mapSceneToCondition(scene);
  const pal = resolveScenePalette(scene.sunElevation, scene.isDay, condition);

  if (useArtV2) {
    const staticBase = measurePaintWithMarks('hero', `${key}:static`, () =>
      makeOffscreenCanvas(
        width,
        height,
        safeDpr,
        (c, w, h) => paintStaticSceneBase(c, w, h, scene, variant),
        false,
        `staticBase:${variant}`
      )
    );
    if (!staticBase) return null;

    const bundle: SceneSpriteBundle = {
      key,
      dpr: safeDpr,
      width,
      height,
      variant,
      condition,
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
      complete: false,
      buildToken: 1,
      isPrewarm: Boolean(options?.isPrewarm),
    };

    const bytes = estimateBundleBytes(bundle);
    sceneBundleCache.set(key, { bundle, bytes });
    sceneBundleCacheBytes += bytes;

    if (options?.isPrewarm) {
      removePrewarmKey(key);
      prewarmedBundleKeys.push(key);
      while (prewarmedBundleKeys.length > MAX_PREWARMED_BUNDLES) {
        const oldPrewarmKey = prewarmedBundleKeys.shift();
        if (!oldPrewarmKey || oldPrewarmKey === key) break;
        const oldEntry = sceneBundleCache.get(oldPrewarmKey);
        if (oldEntry?.bundle.isPrewarm) {
          evictCachedSceneBundleKey(oldPrewarmKey);
        }
      }
    }

    enforceSceneBundleBudget(key);

    const tasks = options?.stageAOnly
      ? []
      : buildDynamicLayerTasks(
          bundle,
          scene,
          width,
          height,
          safeDpr,
          variant,
          condition,
          pal
        );
    if (!options?.stageAOnly) {
      scheduleStagedBundleTasks(bundle, tasks, {
        queue: options?.queue,
        priority: options?.priority ?? 'visible',
        isCurrent: () => {
          if (options?.isCurrent && !options.isCurrent()) return false;
          const current = sceneBundleCache.get(key);
          return Boolean(current && current.bundle === bundle);
        },
        onLayerApplied: () => refreshSceneBundleBytes(key, bundle),
      });
    }

    return bundle;
  }

  const bundle = measurePaintWithMarks('hero', key, () => {
    const staticBase = makeOffscreenCanvas(
      width,
      height,
      safeDpr,
      (c, w, h) => paintStaticSceneBase(c, w, h, scene, variant),
      false,
      `staticBase:${variant}`
    );
    if (!staticBase) return null;

    const syncBundle: SceneSpriteBundle = {
      key,
      dpr: safeDpr,
      width,
      height,
      variant,
      condition,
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
      complete: !options?.stageAOnly,
    };

    if (!options?.stageAOnly) {
      const tasks = buildDynamicLayerTasks(
        syncBundle,
        scene,
        width,
        height,
        safeDpr,
        variant,
        condition,
        pal
      );
      for (const task of tasks) {
        safeRun(
          () => task.paint(),
          (err) => {
            const msg = err instanceof Error ? err.message : String(err);
            logDiagnostic('art', 'error', `Katman boyama hatası (${task.label})`, msg);
          }
        );
      }
    }
    return syncBundle;
  });

  if (!bundle) return null;

  const bytes = estimateBundleBytes(bundle);
  const prev = sceneBundleCache.get(key);
  if (prev) {
    sceneBundleCacheBytes = Math.max(0, sceneBundleCacheBytes - prev.bytes);
    sceneBundleCache.delete(key);
  }
  sceneBundleCache.set(key, { bundle, bytes });
  sceneBundleCacheBytes += bytes;

  enforceSceneBundleBudget(key);
  return bundle;
}

// Pure periodic frame renderer: ONLY uses drawImage + matrix/alpha transforms (zero allocations, zero path ops, exact t mod T loop)
export function renderAnimatedSceneFrame(
  ctx: CanvasRenderingContext2D,
  bundle: SceneSpriteBundle,
  scene: SceneState,
  elapsedSec: number
): void {
  if (
    !bundle ||
    !bundle.staticBase ||
    bundle.staticBase.width <= 0 ||
    bundle.staticBase.height <= 0
  ) {
    return;
  }

  const { width: w, height: h, dpr, variant, condition } = bundle;
  const isHorizon = variant === 'horizon';
  const tMod = ((elapsedSec % LOOP_PERIOD_SEC) + LOOP_PERIOD_SEC) % LOOP_PERIOD_SEC;
  const u = tMod / LOOP_PERIOD_SEC; // Normalized [0, 1) exact periodic phase
  const twoPi = Math.PI * 2;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, Math.round(w * dpr), Math.round(h * dpr));

  // 1. Static painted landscape & ragged deckle mask
  ctx.drawImage(bundle.staticBase, 0, 0);

  ctx.scale(dpr, dpr);

  // 2. Twinkling splash-stars at night (integer cycles over T = 24s)
  if (Array.isArray(bundle.starSprites) && bundle.starSprites.length > 0) {
    bundle.starSprites.forEach((starSprite, idx) => {
      if (!starSprite || starSprite.width <= 0 || starSprite.height <= 0) return;
      const twinkle = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin((u * 3 + idx * 0.42) * twoPi));
      ctx.save();
      ctx.globalAlpha = twinkle;
      ctx.drawImage(starSprite, 0, 0, w, h);
      ctx.restore();
    });
  }

  // 3. Gentle stacked halo breathing (4 cycles per 24s = 6s breathe)
  if (
    bundle.sunGlowSprite &&
    bundle.sunGlowSprite.width > 0 &&
    bundle.sunGlowSprite.height > 0
  ) {
    const pulse = 0.5 + 0.5 * Math.sin(u * twoPi * 4);
    const gx = isHorizon ? w * 0.68 : w * 0.42;
    const sunNorm = Math.max(0, Math.min(1, scene.sunElevation));
    const gy = isHorizon
      ? condition === 'sunrise' || condition === 'sunset'
        ? h * 0.56
        : scene.isDay
          ? h * (0.44 - sunNorm * 0.18)
          : h * 0.3
      : h * 0.38;
    const baseSize = isHorizon ? 148 : 74;
    const drawSize = baseSize + pulse * (isHorizon ? 14 : 8);
    ctx.save();
    ctx.globalAlpha = 0.48 + pulse * 0.24;
    ctx.drawImage(
      bundle.sunGlowSprite,
      gx - drawSize * 0.5,
      gy - drawSize * 0.5,
      drawSize,
      drawSize
    );
    ctx.restore();
  }

  // 4. Drifting multi-lobed cloud washes (pure drawImage transforms, seamless loop over T = 24s)
  if (
    Array.isArray(bundle.cloudSprites) &&
    bundle.cloudSprites.length > 0 &&
    Array.isArray(bundle.cloudBands) &&
    bundle.cloudBands.length > 0
  ) {
    const baseOpacity =
      scene.cloud > 0.75 || scene.precipType === 'storm'
        ? 0.82
        : scene.cloud > 0.45
          ? 0.72
          : 0.62;
    bundle.cloudBands.forEach((band, idx) => {
      const sprite = bundle.cloudSprites[idx];
      if (!band || !sprite || sprite.width <= 0 || sprite.height <= 0) return;
      const phase = (u * band.cyclesPerLoop + band.phaseOffset) % 1;
      const fade = Math.sin(phase * Math.PI);
      const travelSpan = w + band.w * 0.35;
      const drawX = -band.w * 0.18 + phase * travelSpan - band.w * 0.5;
      const verticalBob = Math.sin(phase * twoPi + idx) * (isHorizon ? 2.6 : 1.4);
      const drawY = h * band.yFrac - band.h * 0.5 + verticalBob;
      ctx.save();
      ctx.globalAlpha = fade * baseOpacity * band.alphaScale;
      ctx.drawImage(sprite, drawX, drawY, band.w, band.h);
      ctx.restore();
    });
  }

  // 5. Vignette subtle ~6 fps single-tree breeze slice
  if (
    bundle.treeSwaySheet &&
    bundle.treeSwaySheet.width > 0 &&
    bundle.treeSwaySheet.height > 0
  ) {
    const swayCyclesPerLoop = scene.wind >= 24 ? 16 : 8;
    const steppedFrame =
      Math.floor(((u * swayCyclesPerLoop) % 1) * SWAY_FRAMES) % SWAY_FRAMES;
    const sx = Math.round(steppedFrame * w * dpr);
    const sw = Math.round(w * dpr);
    const sh = Math.round(h * dpr);
    if (sw > 0 && sh > 0 && sx + sw <= bundle.treeSwaySheet.width) {
      ctx.drawImage(bundle.treeSwaySheet, sx, 0, sw, sh, 0, 0, w, h);
    }
  }

  // 6. Floating mist ribbons
  if (
    bundle.mistSprite &&
    bundle.mistSprite.width > 0 &&
    bundle.mistSprite.height > 0
  ) {
    const { width: mistW, height: mistH } = getMistSpriteDimensions(
      w,
      isHorizon ? 'horizon' : 'hero'
    );
    const bands = isHorizon ? 2 : 1;
    for (let i = 0; i < bands; i++) {
      const drift = Math.sin((u * 2 + i * 0.35) * twoPi) * (isHorizon ? 22 : 9);
      const my = h * (0.48 + i * 0.14) - mistH * 0.5;
      ctx.save();
      ctx.globalAlpha = 0.52 + 0.14 * Math.sin((u * 3 + i * 0.25) * twoPi);
      ctx.drawImage(bundle.mistSprite, w * 0.5 - mistW * 0.5 + drift, my, mistW, mistH);
      ctx.restore();
    }
  }

  // 7. Seamless tiling rain / snow sheet
  if (
    bundle.precipTile &&
    bundle.precipTile.width > 0 &&
    bundle.precipTile.height > 0
  ) {
    const cycles =
      scene.precipType === 'snow'
        ? 4
        : scene.precipIntensity >= 0.6
          ? 24
          : 14;
    const pOffset = ((u * cycles) % 1) * h;
    ctx.save();
    ctx.globalAlpha = scene.precipType === 'snow' ? 0.85 : 0.72;
    ctx.drawImage(bundle.precipTile, 0, pOffset, w, h);
    ctx.drawImage(bundle.precipTile, 0, pOffset - h, w, h);
    ctx.restore();
  }

  // 8. Storm flash pulse
  if (
    bundle.lightningSprite &&
    bundle.lightningSprite.width > 0 &&
    bundle.lightningSprite.height > 0
  ) {
    const flashPhase = (u * 4) % 1;
    if (flashPhase > 0.9) {
      const flashAlpha = Math.sin(((flashPhase - 0.9) / 0.1) * Math.PI) * 0.65;
      ctx.save();
      ctx.globalAlpha = flashAlpha;
      ctx.drawImage(bundle.lightningSprite, w * 0.48 - 75, h * 0.36 - 42, 150, 84);
      ctx.restore();
    }
  }

  // 9. Stepped leaf drift in breezy wide scenes
  if (
    bundle.leafSprite &&
    bundle.leafSprite.width > 0 &&
    bundle.leafSprite.height > 0
  ) {
    const stepTick = Math.floor(tMod * STEP_FPS) / (LOOP_PERIOD_SEC * STEP_FPS);
    const leafCycles = scene.wind >= 24 ? 6 : 3;
    const p = (stepTick * leafCycles) % 1;
    const startX = w * 0.8;
    const startY = h * 0.56;
    const dx = -p * 120;
    const dy = Math.sin(p * twoPi) * 7 + p * 18;
    const rot = Math.sin(p * twoPi) * 0.55 + p * 1.2;
    const fade = Math.sin(p * Math.PI);

    ctx.save();
    ctx.translate(startX + dx, startY + dy);
    ctx.rotate(rot);
    ctx.globalAlpha = fade * 0.72;
    ctx.drawImage(bundle.leafSprite, -8, -6, 16, 12);
    ctx.restore();
  }

  ctx.restore();
}

// Accurate lunar phase orb rendered with transparent watercolor + destination-out highlights
export function paintLunarPhaseOrb(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  phaseFraction: number,
  paperTone: TimeOfDayTone = 'day'
): void {
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.3;
  const quantized = Math.round(phaseFraction * 32);
  const seed = hashString(`lunar-orb:${quantized}:${paperTone}`);
  const isNight = paperTone === 'night';
  const pal = resolveScenePalette(isNight ? -0.45 : 0.4, !isNight, 'clear');

  paintOrganicBlob(ctx, cx, cy, r * 1.42, r * 1.38, seed + 1, {
    fill: pal.moonHalo,
    glazes: 2,
    baseAlpha: 0.16,
    roughness: 0.24,
    innerLift: false,
  });

  const stars = [
    { x: cx - r * 1.24, y: cy - r * 0.88 },
    { x: cx + r * 1.2, y: cy - r * 0.68 },
    { x: cx + r * 1.12, y: cy + r * 0.9 },
  ];
  stars.forEach((s, idx) => {
    paintSplashStar(ctx, s.x, s.y, idx === 1 ? 1.3 : 1.0, isNight ? pal.moonCream : pal.pencilInk, 0.75, seed + 30 + idx);
  });

  paintOrganicBlob(ctx, cx, cy, r, r, seed + 2, {
    fill: pal.cloudRim,
    glazes: 2,
    baseAlpha: isNight ? 0.42 : 0.22,
    roughness: 0.08,
    innerLift: false,
  });

  const p = ((phaseFraction % 1) + 1) % 1;
  const illumination = (1 - Math.cos(2 * Math.PI * p)) / 2;

  if (illumination > 0.02) {
    const litPoly: Point2D[] = [];
    const steps = 28;
    const isWaxing = p < 0.5;
    const k = -Math.cos(2 * Math.PI * p);

    if (isWaxing) {
      for (let i = 0; i <= steps; i++) {
        const a = -Math.PI / 2 + (i / steps) * Math.PI;
        litPoly.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
      for (let i = steps; i >= 0; i--) {
        const a = -Math.PI / 2 + (i / steps) * Math.PI;
        litPoly.push({ x: cx - k * Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
    } else {
      for (let i = 0; i <= steps; i++) {
        const a = -Math.PI / 2 - (i / steps) * Math.PI;
        litPoly.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
      for (let i = steps; i >= 0; i--) {
        const a = -Math.PI / 2 + (i / steps) * Math.PI;
        litPoly.push({ x: cx + k * Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
    }

    paintWatercolorWash(ctx, litPoly, seed + 12, {
      fill: pal.moonCream,
      bleedColor: '#FFFFFF',
      edgeColor: pal.moonHalo,
      glazes: 3,
      baseAlpha: 0.48,
      edgeAlpha: 0.24,
      edgeWidth: 0.9,
      subdivisions: 1,
      roughness: 0.08,
      innerLift: false,
    });
  }
}
