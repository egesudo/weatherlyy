import {
  DetailSymbolType,
  WATERCOLOR_PALETTE as P,
  WatercolorCondition,
} from './watercolorTypes';

export interface Point2D {
  x: number;
  y: number;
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

// Subdivide a polygon with stochastic midpoint displacement to create organic silhouettes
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
      const slide = 0.42 + rng() * 0.16;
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
  wobble = 0.14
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
}

// Paint a multi-glaze translucent watercolor wash with edge pigment pooling and optional bleed
export function paintWatercolorWash(
  ctx: CanvasRenderingContext2D,
  basePolygon: Point2D[],
  seed: number,
  style: WashStyle
): void {
  const rng = createSeededRng(seed);
  const glazes = style.glazes ?? 4;
  const baseAlpha = style.baseAlpha ?? 0.22;
  const subdivisions = style.subdivisions ?? 3;
  const roughness = style.roughness ?? 0.34;

  ctx.save();
  for (let g = 0; g < glazes; g++) {
    const poly = subdividePolygon(basePolygon, subdivisions, roughness, rng);
    const shiftX = (rng() - 0.5) * 2.2;
    const shiftY = (rng() - 0.5) * 2.2;
    const shifted = poly.map((p) => ({ x: p.x + shiftX, y: p.y + shiftY }));

    traceClosedPath(ctx, shifted);
    ctx.globalAlpha = baseAlpha * (0.8 + rng() * 0.4);
    ctx.fillStyle = style.fill;
    ctx.fill();

    // Wet-in-wet inner color bleed on middle glaze
    if (style.bleedColor && g === Math.floor(glazes / 2)) {
      const cx = shifted.reduce((s, p) => s + p.x, 0) / shifted.length;
      const cy = shifted.reduce((s, p) => s + p.y, 0) / shifted.length;
      const inner = shifted.map((p) => ({
        x: cx + (p.x - cx) * (0.62 + rng() * 0.14),
        y: cy + (p.y - cy) * (0.62 + rng() * 0.14),
      }));
      traceClosedPath(ctx, inner);
      ctx.globalAlpha = baseAlpha * 0.85;
      ctx.fillStyle = style.bleedColor;
      ctx.fill();
    }
  }

  // Darker pigment accumulation near outer drying edge (backrun ring)
  if (style.edgeColor) {
    const edgePoly = subdividePolygon(basePolygon, subdivisions, roughness * 0.9, rng);
    traceClosedPath(ctx, edgePoly);
    ctx.globalAlpha = style.edgeAlpha ?? 0.22;
    ctx.strokeStyle = style.edgeColor;
    ctx.lineWidth = style.edgeWidth ?? 1.4;
    ctx.lineJoin = 'round';
    ctx.stroke();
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

// Draw delicate variable-pressure graphite pencil stroke
export function drawPencilPath(
  ctx: CanvasRenderingContext2D,
  points: Point2D[],
  seed: number,
  options?: { color?: string; width?: number; alpha?: number; wobble?: number }
): void {
  if (points.length < 2) return;
  const rng = createSeededRng(seed);
  const color = options?.color ?? P.inkWalnut;
  const width = options?.width ?? 1.1;
  const alpha = options?.alpha ?? 0.72;
  const wobble = options?.wobble ?? 0.65;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = alpha;

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const midX = (prev.x + curr.x) / 2 + (rng() - 0.5) * wobble;
    const midY = (prev.y + curr.y) / 2 + (rng() - 0.5) * wobble;
    ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

// Draw a hand-sketched curved pencil arc (e.g., cloud belly contour or sun halo)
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
    const j = (rng() - 0.5) * 0.9;
    pts.push({
      x: cx + Math.cos(a) * (r + j),
      y: cy + Math.sin(a) * (r + j),
    });
  }
  drawPencilPath(ctx, pts, seed + 5, options);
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
    const grain = 236 + Math.floor((rng() - 0.5) * 32);
    data[i] = Math.min(255, grain + 4);
    data[i + 1] = Math.min(255, grain + 1);
    data[i + 2] = Math.max(0, grain - 6);
    data[i + 3] = 255;
  }
  tctx.putImageData(img, 0, 0);
  cachedPaperTile = tile;
  return cachedPaperTile;
}

export function applyPaperGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  alpha = 0.24
): void {
  const tile = getPaperGrainTile();
  if (!tile) return;
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = alpha;
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

// Shared static offscreen sprite cache across tiers & conditions
const staticLayerCache = new Map<string, HTMLCanvasElement>();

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
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.scale(dpr, dpr);
  painter(ctx, width, height);
  if (!skipPaperGrain) {
    applyPaperGrain(ctx, width, height, 0.22);
  }
  ctx.restore();

  if (staticLayerCache.size > 160) {
    const firstKey = staticLayerCache.keys().next().value;
    if (firstKey) staticLayerCache.delete(firstKey);
  }
  staticLayerCache.set(cacheKey, canvas);
  return canvas;
}

// Paint a multi-lobed organic watercolor cloud cluster
export function paintWatercolorCloud(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  seed: number,
  tone: 'light' | 'mid' | 'storm'
): void {
  const fillPrimary =
    tone === 'storm' ? P.slateMid : tone === 'mid' ? P.slateLight : P.skyLight;
  const bleed =
    tone === 'storm' ? P.slateDeep : tone === 'mid' ? P.skyMid : P.butterLight;
  const edge =
    tone === 'storm' ? P.slateDeep : tone === 'mid' ? P.slateMid : P.skyMid;

  // Main upper lobe
  paintOrganicBlob(ctx, cx, cy - 3 * scale, 13 * scale, 8.5 * scale, seed + 1, {
    fill: fillPrimary,
    bleedColor: bleed,
    edgeColor: edge,
    glazes: 4,
    baseAlpha: 0.24,
    edgeAlpha: 0.2,
    edgeWidth: 1.1,
  });
  // Left shoulder lobe
  paintOrganicBlob(ctx, cx - 10 * scale, cy + 2 * scale, 9.5 * scale, 6.5 * scale, seed + 2, {
    fill: fillPrimary,
    edgeColor: edge,
    glazes: 4,
    baseAlpha: 0.22,
    edgeAlpha: 0.18,
    edgeWidth: 1.0,
  });
  // Right lobe
  paintOrganicBlob(ctx, cx + 10.5 * scale, cy + 2.5 * scale, 10 * scale, 6.5 * scale, seed + 3, {
    fill: fillPrimary,
    bleedColor: tone === 'storm' ? P.terracottaLight : bleed,
    edgeColor: edge,
    glazes: 4,
    baseAlpha: 0.22,
    edgeAlpha: 0.18,
    edgeWidth: 1.0,
  });

  // Soft pencil underside sketch
  drawPencilPath(
    ctx,
    [
      { x: cx - 16 * scale, y: cy + 7 * scale },
      { x: cx - 5 * scale, y: cy + 8.5 * scale },
      { x: cx + 7 * scale, y: cy + 8 * scale },
      { x: cx + 16 * scale, y: cy + 6.5 * scale },
    ],
    seed + 9,
    {
      color: tone === 'storm' ? P.slateDeep : P.inkPencil,
      width: Math.max(0.8, 1.05 * scale),
      alpha: 0.56,
    }
  );
}

// Paint organic watercolor sun or moon disc with wet-in-wet halo
export function paintWatercolorOrb(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  seed: number,
  mode: 'sun' | 'sunrise' | 'sunset' | 'moon'
): void {
  if (mode === 'moon') {
    paintOrganicBlob(ctx, cx, cy, r * 1.45, r * 1.45, seed + 1, {
      fill: P.skyLight,
      glazes: 3,
      baseAlpha: 0.22,
    });
    paintOrganicBlob(ctx, cx, cy, r * 0.95, r * 0.95, seed + 2, {
      fill: P.butterLight,
      edgeColor: P.slateMid,
      glazes: 4,
      baseAlpha: 0.28,
      edgeAlpha: 0.2,
      edgeWidth: 1,
    });
    // Crescent shadow nibble with paper ivory
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = P.paperIvory;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(cx + r * 0.36, cy - r * 0.18, r * 0.72, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawPencilArc(ctx, cx, cy, r * 0.88, 0.7, 5.1, seed + 5, {
      color: P.slateDeep,
      width: 1.05,
      alpha: 0.65,
    });
    return;
  }

  const haloFill =
    mode === 'sunset' ? P.terracottaLight : mode === 'sunrise' ? P.butterLight : P.butterLight;
  const coreFill =
    mode === 'sunset' ? P.terracottaMid : mode === 'sunrise' ? P.butterMid : P.butterMid;
  const edge = mode === 'sunset' ? P.terracottaDeep : P.butterDeep;

  paintOrganicBlob(ctx, cx, cy, r * 1.65, r * 1.65, seed + 1, {
    fill: haloFill,
    glazes: 3,
    baseAlpha: 0.2,
  });
  paintOrganicBlob(ctx, cx, cy, r, r, seed + 2, {
    fill: coreFill,
    bleedColor: mode === 'sunset' ? P.butterMid : P.terracottaLight,
    edgeColor: edge,
    glazes: 5,
    baseAlpha: 0.24,
    edgeAlpha: 0.24,
    edgeWidth: 1.15,
  });

  drawPencilArc(ctx, cx, cy, r * 0.86, 0.2, Math.PI * 1.85, seed + 4, {
    color: mode === 'sunset' ? P.terracottaDeep : P.inkPencil,
    width: 0.95,
    alpha: 0.58,
  });
}

// Draw a delicate botanical hillside + sage foliage vignette for Hero scenes
export function paintBotanicalHillside(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  condition: WatercolorCondition,
  seed: number
): void {
  const isSnow = condition === 'snow' || condition === 'snowShowers';
  const isStorm = condition === 'thunderstorms' || condition === 'heavyRain';
  const hillFill = isSnow ? P.skyLight : isStorm ? P.earthLight : P.sageLight;
  const hillBleed = isSnow ? P.slateLight : isStorm ? P.sageMid : P.sageMid;
  const hillEdge = isSnow ? P.slateMid : P.sageDeep;

  const hillPoly: Point2D[] = [
    { x: w * 0.06, y: h * 0.86 },
    { x: w * 0.26, y: h * 0.72 },
    { x: w * 0.52, y: h * 0.77 },
    { x: w * 0.78, y: h * 0.69 },
    { x: w * 0.94, y: h * 0.82 },
    { x: w * 0.88, y: h * 0.93 },
    { x: w * 0.14, y: h * 0.94 },
  ];

  paintWatercolorWash(ctx, hillPoly, seed + 30, {
    fill: hillFill,
    bleedColor: hillBleed,
    edgeColor: hillEdge,
    glazes: 4,
    baseAlpha: isSnow ? 0.18 : 0.24,
    edgeAlpha: 0.22,
    edgeWidth: 1.2,
    roughness: 0.24,
  });

  // Fine pencil contour ridge
  drawPencilPath(
    ctx,
    [
      { x: w * 0.08, y: h * 0.85 },
      { x: w * 0.27, y: h * 0.72 },
      { x: w * 0.53, y: h * 0.78 },
      { x: w * 0.79, y: h * 0.70 },
      { x: w * 0.93, y: h * 0.81 },
    ],
    seed + 31,
    { color: P.inkWalnut, width: 1.0, alpha: 0.62 }
  );

  // Small watercolor foliage cluster & slender pencil tree trunk on right ridge
  const treeX = w * 0.77;
  const treeBaseY = h * 0.73;
  drawPencilPath(
    ctx,
    [
      { x: treeX, y: treeBaseY + 12 },
      { x: treeX - 1, y: treeBaseY - 10 },
      { x: treeX - 7, y: treeBaseY - 22 },
    ],
    seed + 32,
    { color: P.inkUmber, width: 1.25, alpha: 0.68 }
  );
  drawPencilPath(
    ctx,
    [
      { x: treeX - 0.5, y: treeBaseY - 8 },
      { x: treeX + 7, y: treeBaseY - 19 },
    ],
    seed + 33,
    { color: P.inkUmber, width: 1.0, alpha: 0.62 }
  );

  // Leafy canopy wash (unless winter snow)
  if (!isSnow) {
    paintOrganicBlob(ctx, treeX - 1, treeBaseY - 22, 16, 12, seed + 34, {
      fill: isStorm ? P.slateMid : P.sageMid,
      bleedColor: condition === 'sunset' ? P.terracottaLight : P.sageLight,
      edgeColor: P.sageDeep,
      glazes: 4,
      baseAlpha: 0.24,
      edgeAlpha: 0.2,
    });
  }
}

// Paint static base layer for Tier B (Forecast 36–40px) across all 15 conditions
export function paintForecastStaticLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  condition: WatercolorCondition,
  isDay: boolean
): void {
  const cx = w / 2;
  const cy = h / 2;
  const seed = hashString(`forecast:${condition}:${isDay}`);

  switch (condition) {
    case 'clear': {
      paintWatercolorOrb(ctx, cx, cy, w * 0.24, seed, isDay ? 'sun' : 'moon');
      if (isDay) {
        const rays = 8;
        for (let i = 0; i < rays; i++) {
          const a = (i / rays) * Math.PI * 2;
          drawPencilPath(
            ctx,
            [
              { x: cx + Math.cos(a) * w * 0.3, y: cy + Math.sin(a) * w * 0.3 },
              { x: cx + Math.cos(a) * w * 0.4, y: cy + Math.sin(a) * w * 0.4 },
            ],
            seed + i,
            { color: P.inkPencil, width: 0.9, alpha: 0.65 }
          );
        }
      }
      break;
    }

    case 'mainlyClear': {
      paintWatercolorOrb(ctx, cx + w * 0.08, cy - h * 0.06, w * 0.21, seed, isDay ? 'sun' : 'moon');
      paintWatercolorCloud(ctx, cx - w * 0.1, cy + h * 0.16, w / 68, seed + 50, 'light');
      break;
    }

    case 'partlyCloudy': {
      paintWatercolorOrb(ctx, cx + w * 0.15, cy - h * 0.14, w * 0.19, seed, isDay ? 'sun' : 'moon');
      paintWatercolorCloud(ctx, cx - w * 0.04, cy + h * 0.1, w / 52, seed + 60, 'light');
      break;
    }

    case 'cloudy': {
      paintWatercolorCloud(ctx, cx + w * 0.1, cy - h * 0.08, w / 58, seed + 70, 'light');
      paintWatercolorCloud(ctx, cx - w * 0.06, cy + h * 0.08, w / 50, seed + 75, 'mid');
      break;
    }

    case 'overcast': {
      paintOrganicBlob(ctx, cx, cy - h * 0.04, w * 0.4, h * 0.26, seed + 80, {
        fill: P.slateLight,
        bleedColor: P.slateMid,
        edgeColor: P.slateDeep,
        glazes: 4,
        baseAlpha: 0.25,
        edgeAlpha: 0.2,
      });
      paintWatercolorCloud(ctx, cx - w * 0.04, cy + h * 0.05, w / 50, seed + 85, 'mid');
      break;
    }

    case 'fog': {
      for (let i = 0; i < 3; i++) {
        const y = h * (0.34 + i * 0.16);
        paintOrganicBlob(ctx, cx + (i % 2 === 0 ? -2 : 2), y, w * 0.34, h * 0.09, seed + 90 + i, {
          fill: i === 1 ? P.sageLight : P.skyLight,
          edgeColor: P.slateMid,
          glazes: 3,
          baseAlpha: 0.24,
          edgeAlpha: 0.16,
        });
        drawPencilPath(
          ctx,
          [
            { x: w * 0.18, y },
            { x: w * 0.5, y: y + (i % 2 === 0 ? -1.2 : 1.2) },
            { x: w * 0.82, y },
          ],
          seed + 95 + i,
          { color: P.inkPencil, width: 0.95, alpha: 0.65 }
        );
      }
      break;
    }

    case 'drizzle':
    case 'lightRain':
    case 'heavyRain': {
      const tone = condition === 'heavyRain' ? 'storm' : 'mid';
      paintWatercolorCloud(ctx, cx, cy - h * 0.1, w / 52, seed + 100, tone);
      const count = condition === 'drizzle' ? 3 : condition === 'lightRain' ? 4 : 5;
      for (let i = 0; i < count; i++) {
        const rx = w * (0.26 + (i / Math.max(count - 1, 1)) * 0.48);
        const startY = h * 0.62;
        const len = condition === 'drizzle' ? h * 0.12 : condition === 'heavyRain' ? h * 0.24 : h * 0.18;
        drawPencilPath(
          ctx,
          [
            { x: rx, y: startY },
            { x: rx - 2.5, y: startY + len },
          ],
          seed + 110 + i,
          {
            color: condition === 'heavyRain' ? P.slateDeep : P.skyDeep,
            width: condition === 'heavyRain' ? 1.2 : 0.95,
            alpha: 0.78,
          }
        );
      }
      break;
    }

    case 'snow':
    case 'snowShowers': {
      paintWatercolorCloud(ctx, cx, cy - h * 0.1, w / 54, seed + 120, 'light');
      const flakes = condition === 'snowShowers' ? 5 : 4;
      for (let i = 0; i < flakes; i++) {
        const fx = w * (0.26 + (i / Math.max(flakes - 1, 1)) * 0.48);
        const fy = h * (0.68 + (i % 2) * 0.12);
        paintOrganicBlob(ctx, fx, fy, 2.2, 2.2, seed + 125 + i, {
          fill: P.skyLight,
          edgeColor: P.slateMid,
          glazes: 2,
          baseAlpha: 0.35,
          edgeAlpha: 0.3,
          edgeWidth: 0.7,
        });
        drawPencilPath(
          ctx,
          [
            { x: fx - 2, y: fy },
            { x: fx + 2, y: fy },
          ],
          seed + 135 + i,
          { color: P.inkPencil, width: 0.85, alpha: 0.7 }
        );
        drawPencilPath(
          ctx,
          [
            { x: fx, y: fy - 2 },
            { x: fx, y: fy + 2 },
          ],
          seed + 145 + i,
          { color: P.inkPencil, width: 0.85, alpha: 0.7 }
        );
      }
      break;
    }

    case 'thunderstorms': {
      paintWatercolorCloud(ctx, cx, cy - h * 0.12, w / 52, seed + 150, 'storm');
      paintOrganicBlob(ctx, cx, cy + h * 0.18, w * 0.16, h * 0.16, seed + 152, {
        fill: P.terracottaLight,
        glazes: 3,
        baseAlpha: 0.25,
      });
      drawPencilPath(
        ctx,
        [
          { x: cx + 2, y: h * 0.54 },
          { x: cx - 4, y: h * 0.7 },
          { x: cx + 2, y: h * 0.7 },
          { x: cx - 3, y: h * 0.88 },
        ],
        seed + 155,
        { color: P.terracottaDeep, width: 1.45, alpha: 0.9 }
      );
      break;
    }

    case 'windy': {
      paintWatercolorCloud(ctx, cx - w * 0.08, cy - h * 0.12, w / 64, seed + 160, 'light');
      for (let i = 0; i < 2; i++) {
        const y = h * (0.56 + i * 0.16);
        drawPencilPath(
          ctx,
          [
            { x: w * 0.16, y },
            { x: w * 0.48, y: y - 2.5 },
            { x: w * 0.78, y: y + 1 },
            { x: w * 0.84, y: y - 4 },
          ],
          seed + 162 + i,
          { color: P.skyDeep, width: 1.15, alpha: 0.76 }
        );
      }
      // Small sage leaf swept in breeze
      paintOrganicBlob(ctx, w * 0.76, h * 0.34, 4.2, 2.3, seed + 168, {
        fill: P.sageMid,
        edgeColor: P.sageDeep,
        glazes: 3,
        baseAlpha: 0.3,
        edgeAlpha: 0.28,
      });
      break;
    }

    case 'sunrise':
    case 'sunset': {
      const mode = condition === 'sunrise' ? 'sunrise' : 'sunset';
      paintWatercolorOrb(ctx, cx, h * 0.62, w * 0.22, seed + 170, mode);
      ctx.save();
      ctx.fillStyle = P.paperIvory;
      ctx.fillRect(0, h * 0.66, w, h * 0.34);
      ctx.restore();
      drawPencilPath(
        ctx,
        [
          { x: w * 0.14, y: h * 0.66 },
          { x: w * 0.86, y: h * 0.66 },
        ],
        seed + 175,
        { color: P.inkWalnut, width: 1.1, alpha: 0.72 }
      );
      break;
    }
  }
}

// Paint static base layer for Tier C (Detail symbols 28px)
export function paintDetailStaticLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  symbol: DetailSymbolType
): void {
  const cx = w / 2;
  const cy = h / 2;
  const seed = hashString(`detail:${symbol}`);

  switch (symbol) {
    case 'humidity': {
      const dropPoly: Point2D[] = [
        { x: cx, y: h * 0.16 },
        { x: cx + w * 0.22, y: h * 0.56 },
        { x: cx + w * 0.18, y: h * 0.78 },
        { x: cx, y: h * 0.85 },
        { x: cx - w * 0.18, y: h * 0.78 },
        { x: cx - w * 0.22, y: h * 0.56 },
      ];
      paintWatercolorWash(ctx, dropPoly, seed, {
        fill: P.skyMid,
        bleedColor: P.skyLight,
        edgeColor: P.skyDeep,
        glazes: 4,
        baseAlpha: 0.25,
        edgeAlpha: 0.28,
        edgeWidth: 1.05,
        roughness: 0.16,
      });
      drawPencilPath(
        ctx,
        [
          { x: cx, y: h * 0.18 },
          { x: cx + w * 0.19, y: h * 0.58 },
          { x: cx, y: h * 0.83 },
          { x: cx - w * 0.19, y: h * 0.58 },
          { x: cx, y: h * 0.18 },
        ],
        seed + 4,
        { color: P.skyDeep, width: 0.95, alpha: 0.72 }
      );
      break;
    }

    case 'wind': {
      paintForecastStaticLayer(ctx, w, h, 'windy', true);
      break;
    }

    case 'uv': {
      paintForecastStaticLayer(ctx, w, h, 'clear', true);
      break;
    }

    case 'sunrise': {
      paintForecastStaticLayer(ctx, w, h, 'sunrise', true);
      break;
    }

    case 'sunset': {
      paintForecastStaticLayer(ctx, w, h, 'sunset', false);
      break;
    }
  }
}

// Paint static background watercolor base for Tier A Hero Vignette
export function paintHeroStaticLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  condition: WatercolorCondition,
  isDay: boolean
): void {
  const seed = hashString(`hero:${condition}:${isDay}`);

  // Sky wash atmosphere
  const skyWash1 =
    condition === 'thunderstorms' || condition === 'heavyRain'
      ? P.slateMid
      : condition === 'sunset'
        ? P.terracottaLight
        : condition === 'fog' || condition === 'overcast'
          ? P.slateLight
          : isDay
            ? P.skyLight
            : P.slateMid;

  const skyWash2 =
    condition === 'clear' || condition === 'mainlyClear'
      ? P.butterLight
      : condition === 'sunset'
        ? P.butterMid
        : condition === 'sunrise'
          ? P.butterLight
          : P.skyLight;

  paintOrganicBlob(ctx, w * 0.44, h * 0.36, w * 0.36, h * 0.26, seed + 1, {
    fill: skyWash1,
    bleedColor: skyWash2,
    edgeColor: condition === 'thunderstorms' ? P.slateDeep : P.skyMid,
    glazes: 5,
    baseAlpha: 0.18,
    edgeAlpha: 0.12,
    edgeWidth: 1.2,
  });

  paintOrganicBlob(ctx, w * 0.64, h * 0.3, w * 0.26, h * 0.2, seed + 2, {
    fill: skyWash2,
    glazes: 4,
    baseAlpha: 0.2,
  });

  // Prominent sun / moon / horizon glow
  if (
    condition === 'clear' ||
    condition === 'mainlyClear' ||
    condition === 'partlyCloudy'
  ) {
    paintWatercolorOrb(
      ctx,
      condition === 'partlyCloudy' ? w * 0.34 : w * 0.56,
      h * 0.33,
      22,
      seed + 10,
      isDay ? 'sun' : 'moon'
    );
  } else if (condition === 'sunrise' || condition === 'sunset') {
    paintWatercolorOrb(ctx, w * 0.45, h * 0.62, 26, seed + 11, condition);
  }

  // Static cloud layers behind animated wisps
  if (
    condition === 'partlyCloudy' ||
    condition === 'cloudy' ||
    condition === 'overcast' ||
    condition === 'drizzle' ||
    condition === 'lightRain' ||
    condition === 'heavyRain' ||
    condition === 'thunderstorms' ||
    condition === 'snow' ||
    condition === 'snowShowers'
  ) {
    const tone =
      condition === 'thunderstorms' || condition === 'heavyRain'
        ? 'storm'
        : condition === 'overcast' || condition === 'lightRain'
          ? 'mid'
          : 'light';
    paintWatercolorCloud(ctx, w * 0.42, h * 0.36, 1.55, seed + 20, tone);
    if (condition === 'overcast' || condition === 'cloudy' || condition === 'thunderstorms') {
      paintWatercolorCloud(ctx, w * 0.63, h * 0.41, 1.35, seed + 24, tone);
    }
  }

  // Botanical sage hillside & fine pencil tree
  paintBotanicalHillside(ctx, w, h, condition, seed + 40);

  // Subtle distant hand-drawn birds on clear/partly cloudy/windy days
  if (
    isDay &&
    (condition === 'clear' ||
      condition === 'mainlyClear' ||
      condition === 'partlyCloudy' ||
      condition === 'windy')
  ) {
    const birdPts = [
      { x: w * 0.25, y: h * 0.28 },
      { x: w * 0.3, y: h * 0.24 },
      { x: w * 0.35, y: h * 0.31 },
    ];
    birdPts.forEach((b, idx) => {
      drawPencilPath(
        ctx,
        [
          { x: b.x - 4, y: b.y + 1.2 },
          { x: b.x, y: b.y - 1.5 },
          { x: b.x + 4, y: b.y + 1.2 },
        ],
        seed + 70 + idx,
        { color: P.inkWalnut, width: 0.9, alpha: 0.55, wobble: 0.2 }
      );
    });
  }
}

// Paint panoramic top sky horizon Canvas stage (replaces all static JPGs)
export function paintHorizonPanoramaBase(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  condition: WatercolorCondition,
  isDay: boolean
): void {
  const seed = hashString(`horizon:${condition}:${isDay}`);

  const primary =
    condition === 'thunderstorms' || condition === 'heavyRain'
      ? P.slateMid
      : condition === 'fog' || condition === 'overcast'
        ? P.slateLight
        : condition === 'sunset'
          ? P.terracottaLight
          : isDay
            ? P.skyLight
            : P.slateDeep;

  const secondary =
    condition === 'clear' || condition === 'mainlyClear' || condition === 'sunrise'
      ? P.butterLight
      : condition === 'sunset'
        ? P.butterMid
        : P.skyLight;

  const meadow =
    condition === 'snow' || condition === 'snowShowers'
      ? P.skyLight
      : condition === 'thunderstorms'
        ? P.earthLight
        : P.sageLight;

  // Wide overlapping sky washes bleeding organically into paper
  paintOrganicBlob(ctx, w * 0.32, h * 0.42, w * 0.28, h * 0.3, seed + 1, {
    fill: primary,
    bleedColor: secondary,
    edgeColor: isDay ? P.skyMid : P.slateMid,
    glazes: 5,
    baseAlpha: isDay ? 0.2 : 0.16,
    edgeAlpha: 0.14,
    edgeWidth: 1.4,
    roughness: 0.28,
  });

  paintOrganicBlob(ctx, w * 0.66, h * 0.38, w * 0.27, h * 0.27, seed + 2, {
    fill: secondary,
    bleedColor: condition === 'sunset' ? P.terracottaLight : P.skyLight,
    glazes: 4,
    baseAlpha: 0.22,
    roughness: 0.3,
  });

  // Soft distant horizon ridge wash
  paintWatercolorWash(
    ctx,
    [
      { x: w * 0.05, y: h * 0.82 },
      { x: w * 0.26, y: h * 0.68 },
      { x: w * 0.54, y: h * 0.74 },
      { x: w * 0.8, y: h * 0.67 },
      { x: w * 0.95, y: h * 0.78 },
      { x: w * 0.91, y: h * 0.92 },
      { x: w * 0.09, y: h * 0.92 },
    ],
    seed + 3,
    {
      fill: meadow,
      bleedColor: condition === 'snow' ? P.slateLight : P.sageMid,
      edgeColor: condition === 'snow' ? P.slateMid : P.sageDeep,
      glazes: 4,
      baseAlpha: 0.22,
      edgeAlpha: 0.15,
      edgeWidth: 1.3,
      roughness: 0.2,
    }
  );

  // Delicate graphite horizon pencil line
  drawPencilPath(
    ctx,
    [
      { x: w * 0.07, y: h * 0.81 },
      { x: w * 0.27, y: h * 0.69 },
      { x: w * 0.54, y: h * 0.75 },
      { x: w * 0.81, y: h * 0.68 },
      { x: w * 0.94, y: h * 0.78 },
    ],
    seed + 4,
    { color: P.inkPencil, width: 0.95, alpha: 0.42 }
  );

  // Small distant pencil grove on right horizon
  const groveX = w * 0.82;
  const groveY = h * 0.69;
  for (let i = 0; i < 3; i++) {
    const tx = groveX + (i - 1) * 18;
    const th = 16 + (i % 2) * 8;
    drawPencilPath(
      ctx,
      [
        { x: tx, y: groveY + 6 },
        { x: tx, y: groveY - th },
      ],
      seed + 10 + i,
      { color: P.inkWalnut, width: 1.0, alpha: 0.48 }
    );
    paintOrganicBlob(ctx, tx, groveY - th - 2, 11, 8, seed + 20 + i, {
      fill: condition === 'snow' ? P.slateLight : P.sageMid,
      glazes: 3,
      baseAlpha: 0.2,
    });
  }
}

type CloudWashTone = 'light' | 'mid' | 'storm' | 'night';

// Pre-paint an elongated, multi-lobed organic watercolor cloud wash sprite for smooth 60fps drift
function paintCloudWashSprite(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  variantIndex: number,
  tone: CloudWashTone
): void {
  const seed = hashString(`cloud-wash-sprite:${tone}:${variantIndex}`);
  const fill =
    tone === 'storm'
      ? P.slateMid
      : tone === 'night'
        ? P.skyDeep
        : tone === 'mid'
          ? P.slateLight
          : P.skyLight;
  const bleed =
    tone === 'storm'
      ? P.terracottaLight
      : tone === 'night'
        ? P.slateMid
        : tone === 'mid'
          ? P.skyMid
          : P.butterLight;
  const edge =
    tone === 'storm'
      ? P.slateDeep
      : tone === 'night'
        ? P.slateDeep
        : tone === 'mid'
          ? P.slateMid
          : P.skyMid;

  const lobes: Array<{ cx: number; cy: number; rx: number; ry: number; bleed?: boolean }> =
    variantIndex % 3 === 0
      ? [
          { cx: w * 0.28, cy: h * 0.56, rx: w * 0.18, ry: h * 0.24 },
          { cx: w * 0.48, cy: h * 0.44, rx: w * 0.24, ry: h * 0.31, bleed: true },
          { cx: w * 0.67, cy: h * 0.52, rx: w * 0.2, ry: h * 0.25 },
          { cx: w * 0.81, cy: h * 0.6, rx: w * 0.12, ry: h * 0.17 },
        ]
      : variantIndex % 3 === 1
        ? [
            { cx: w * 0.2, cy: h * 0.58, rx: w * 0.14, ry: h * 0.18 },
            { cx: w * 0.4, cy: h * 0.48, rx: w * 0.23, ry: h * 0.28, bleed: true },
            { cx: w * 0.61, cy: h * 0.45, rx: w * 0.21, ry: h * 0.27 },
            { cx: w * 0.78, cy: h * 0.57, rx: w * 0.15, ry: h * 0.2 },
          ]
        : [
            { cx: w * 0.24, cy: h * 0.54, rx: w * 0.17, ry: h * 0.22 },
            { cx: w * 0.45, cy: h * 0.5, rx: w * 0.24, ry: h * 0.26, bleed: true },
            { cx: w * 0.64, cy: h * 0.46, rx: w * 0.2, ry: h * 0.28 },
            { cx: w * 0.79, cy: h * 0.58, rx: w * 0.13, ry: h * 0.18 },
          ];

  lobes.forEach((lobe, idx) => {
    paintOrganicBlob(ctx, lobe.cx, lobe.cy, lobe.rx, lobe.ry, seed + idx * 13, {
      fill,
      bleedColor: lobe.bleed ? bleed : undefined,
      edgeColor: edge,
      glazes: 4,
      baseAlpha: tone === 'storm' ? 0.2 : 0.18,
      edgeAlpha: tone === 'storm' ? 0.18 : 0.12,
      edgeWidth: 1.0,
      roughness: 0.34,
      subdivisions: 3,
    });
  });
}

// Seamless elapsed-time environmental animation overlay (zero visible jump)
export function paintAnimatedAtmosphereOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  condition: WatercolorCondition,
  isDay: boolean,
  elapsedSec: number,
  variant: 'hero' | 'horizon',
  windSpeed = 0
): void {
  const isHorizon = variant === 'horizon';

  // 1. Soft ambient sun/moon light glow breathing gently
  if (
    condition === 'clear' ||
    condition === 'mainlyClear' ||
    condition === 'partlyCloudy' ||
    condition === 'sunrise' ||
    condition === 'sunset'
  ) {
    const pulse = 0.5 + 0.5 * Math.sin((elapsedSec / 6.5) * Math.PI * 2);
    const gx = isHorizon ? w * 0.64 : condition === 'partlyCloudy' ? w * 0.34 : w * 0.56;
    const gy = isHorizon ? h * 0.36 : condition === 'sunrise' || condition === 'sunset' ? h * 0.62 : h * 0.33;
    const radius = (isHorizon ? 85 : 36) + pulse * (isHorizon ? 14 : 6);

    const grad = ctx.createRadialGradient(gx, gy, 2, gx, gy, radius);
    const glowHex = condition === 'sunset' ? P.terracottaLight : isDay ? P.butterLight : P.skyLight;
    grad.addColorStop(0, glowHex);
    grad.addColorStop(1, 'rgba(251, 248, 241, 0)');
    ctx.save();
    ctx.globalAlpha = 0.22 + pulse * 0.12;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(gx, gy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 2. Soft multi-lobed watercolor cloud washes drifting across staggered horizon bands
  if (
    condition === 'mainlyClear' ||
    condition === 'partlyCloudy' ||
    condition === 'cloudy' ||
    condition === 'overcast' ||
    condition === 'windy' ||
    condition === 'drizzle' ||
    condition === 'lightRain' ||
    condition === 'heavyRain' ||
    condition === 'snow' ||
    condition === 'snowShowers' ||
    condition === 'thunderstorms'
  ) {
    const tone: CloudWashTone =
      condition === 'thunderstorms' || condition === 'heavyRain'
        ? 'storm'
        : !isDay
          ? 'night'
          : condition === 'cloudy' ||
              condition === 'overcast' ||
              condition === 'drizzle' ||
              condition === 'lightRain' ||
              condition === 'snow' ||
              condition === 'snowShowers'
            ? 'mid'
            : 'light';

    const bands = isHorizon
      ? condition === 'mainlyClear'
        ? [
            { yFrac: 0.22, w: 220, h: 72, basePeriod: 44, phaseOffset: 0.12, alphaScale: 0.58 },
            { yFrac: 0.35, w: 260, h: 80, basePeriod: 52, phaseOffset: 0.56, alphaScale: 0.52 },
          ]
        : [
            { yFrac: 0.17, w: 230, h: 72, basePeriod: 46, phaseOffset: 0.08, alphaScale: 0.62 },
            { yFrac: 0.27, w: 300, h: 90, basePeriod: 38, phaseOffset: 0.39, alphaScale: 0.78 },
            { yFrac: 0.38, w: 265, h: 82, basePeriod: 50, phaseOffset: 0.67, alphaScale: 0.68 },
            { yFrac: 0.48, w: 330, h: 96, basePeriod: 42, phaseOffset: 0.85, alphaScale: 0.56 },
          ]
      : [
          { yFrac: 0.23, w: 118, h: 40, basePeriod: 32, phaseOffset: 0.15, alphaScale: 0.62 },
          { yFrac: 0.36, w: 136, h: 46, basePeriod: 39, phaseOffset: 0.62, alphaScale: 0.58 },
        ];

    const windBoost =
      condition === 'windy'
        ? 1.45
        : condition === 'thunderstorms' || condition === 'heavyRain'
          ? 1.25
          : 1 + Math.min(Math.max(windSpeed, 0), 50) / 110;

    const baseOpacity =
      condition === 'overcast' || condition === 'thunderstorms' || condition === 'heavyRain'
        ? 0.82
        : condition === 'cloudy' || condition === 'lightRain'
          ? 0.74
          : 0.66;

    const spriteDpr =
      typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    bands.forEach((band, idx) => {
      const sprite = getOrCreateCachedCanvas(
        `cloud-wash:${tone}:${idx % 3}:${band.w}x${band.h}:${spriteDpr}`,
        band.w,
        band.h,
        spriteDpr,
        (c, sw, sh) => paintCloudWashSprite(c, sw, sh, idx, tone),
        true
      );
      if (!sprite) return;

      const period = band.basePeriod / windBoost;
      const phase = ((elapsedSec / period + band.phaseOffset) % 1 + 1) % 1;
      // Smooth sine bell envelope so cloud washes fade into paper with zero jump
      const fade = Math.sin(phase * Math.PI);
      const travelSpan = w + band.w * 0.4;
      const drawX = -band.w * 0.2 + phase * travelSpan - band.w * 0.5;
      const verticalBob = Math.sin(phase * Math.PI * 2 + idx) * (isHorizon ? 3.2 : 1.8);
      const drawY = h * band.yFrac - band.h * 0.5 + verticalBob;

      ctx.save();
      ctx.globalAlpha = fade * baseOpacity * band.alphaScale;
      ctx.drawImage(sprite, drawX, drawY, band.w, band.h);
      ctx.restore();
    });
  }

  // 3. Floating mist ribbons
  if (condition === 'fog' || condition === 'lightRain' || condition === 'drizzle') {
    const bands = isHorizon ? 3 : 2;
    for (let i = 0; i < bands; i++) {
      const drift = Math.sin(((elapsedSec + i * 4) / 11) * Math.PI * 2) * (isHorizon ? 26 : 12);
      const y = h * (0.48 + i * 0.14);
      ctx.save();
      ctx.globalAlpha = 0.24 + 0.08 * Math.sin(((elapsedSec + i * 2) / 7) * Math.PI * 2);
      ctx.fillStyle = i % 2 === 0 ? P.skyLight : P.sageLight;
      ctx.beginPath();
      ctx.ellipse(w * 0.5 + drift, y, w * 0.34, isHorizon ? 16 : 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 4. Gentle falling rain & subtle thunder pulse
  if (
    condition === 'drizzle' ||
    condition === 'lightRain' ||
    condition === 'heavyRain' ||
    condition === 'thunderstorms'
  ) {
    const count = isHorizon
      ? condition === 'heavyRain' || condition === 'thunderstorms'
        ? 26
        : 14
      : condition === 'heavyRain' || condition === 'thunderstorms'
        ? 14
        : 8;
    const speed = condition === 'heavyRain' || condition === 'thunderstorms' ? 1.5 : 0.95;

    ctx.save();
    ctx.strokeStyle = condition === 'heavyRain' || condition === 'thunderstorms' ? P.slateDeep : P.skyDeep;
    ctx.lineCap = 'round';
    ctx.lineWidth = condition === 'drizzle' ? 0.85 : 1.05;

    for (let i = 0; i < count; i++) {
      const period = 1.6 / speed + (i % 4) * 0.18;
      const p = ((elapsedSec + i * 0.37) % period) / period;
      const startX = w * (0.16 + ((i * 19) % 68) / 100);
      const y = h * (0.32 + p * 0.56);
      const x = startX - p * (isHorizon ? 26 : 14);
      const len = condition === 'drizzle' ? 7 : 13;
      const fade = Math.sin(p * Math.PI);

      ctx.globalAlpha = fade * 0.42;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 3, y + len);
      ctx.stroke();
    }

    if (condition === 'thunderstorms') {
      // Subtle ambient warm lightning glow inside storm clouds every ~7s
      const flashCycle = (elapsedSec % 7.2) / 7.2;
      const flashAlpha = flashCycle > 0.92 ? Math.sin(((flashCycle - 0.92) / 0.08) * Math.PI) * 0.28 : 0;
      if (flashAlpha > 0.01) {
        ctx.globalAlpha = flashAlpha;
        ctx.fillStyle = P.butterLight;
        ctx.beginPath();
        ctx.ellipse(w * 0.48, h * 0.38, w * 0.22, h * 0.14, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // 5. Delicate snow movement
  if (condition === 'snow' || condition === 'snowShowers') {
    const count = isHorizon ? 24 : 14;
    ctx.save();
    for (let i = 0; i < count; i++) {
      const period = 4.5 + (i % 5) * 0.7;
      const p = ((elapsedSec + i * 0.63) % period) / period;
      const baseX = w * (0.12 + ((i * 23) % 76) / 100);
      const sway = Math.sin(p * Math.PI * 2 + i) * (isHorizon ? 14 : 7);
      const x = baseX + sway;
      const y = h * (0.22 + p * 0.64);
      const fade = Math.sin(p * Math.PI);

      ctx.globalAlpha = fade * 0.72;
      ctx.fillStyle = P.paperIvory;
      ctx.strokeStyle = P.slateMid;
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.arc(x, y, i % 3 === 0 ? 2.4 : 1.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6. Slowly moving leaves on hero botanical vignette & windy skies
  if (!isHorizon || condition === 'windy') {
    const leafCount = condition === 'windy' ? 4 : 2;
    const speedFactor = condition === 'windy' ? 1.8 : 0.75;
    ctx.save();
    for (let i = 0; i < leafCount; i++) {
      const period = (5.8 + i * 1.4) / speedFactor;
      const p = ((elapsedSec + i * 1.9) % period) / period;
      const startX = isHorizon ? w * 0.78 : w * 0.74;
      const startY = isHorizon ? h * 0.56 : h * 0.55;
      const dx = -p * (isHorizon ? 140 : 64);
      const dy = Math.sin(p * Math.PI * 2 + i) * 9 + p * 22;
      const rot = Math.sin(p * Math.PI * 2) * 0.6 + p * 1.4;
      const fade = Math.sin(p * Math.PI);

      ctx.save();
      ctx.translate(startX + dx, startY + dy);
      ctx.rotate(rot);
      ctx.globalAlpha = fade * 0.62;
      ctx.fillStyle = i % 2 === 0 ? P.sageMid : P.terracottaMid;
      ctx.beginPath();
      ctx.ellipse(0, 0, 4.2, 1.9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
}

// Paint an accurate lunar phase orb in transparent watercolor + delicate graphite pencil
export function paintLunarPhaseOrb(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  phaseFraction: number
): void {
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.31;
  const quantized = Math.round(phaseFraction * 32);
  const seed = hashString(`lunar-orb:${quantized}`);
  const rng = createSeededRng(seed);

  // Soft twilight sky-slate atmospheric wash halo behind the moon
  paintOrganicBlob(ctx, cx, cy, r * 1.48, r * 1.42, seed + 1, {
    fill: P.skyLight,
    bleedColor: P.slateLight,
    glazes: 3,
    baseAlpha: 0.2,
    roughness: 0.26,
  });

  // Subtle dusty star flecks in warm graphite & pale gold
  const stars = [
    { x: cx - r * 1.28, y: cy - r * 0.92 },
    { x: cx + r * 1.24, y: cy - r * 0.72 },
    { x: cx + r * 1.18, y: cy + r * 0.95 },
  ];
  stars.forEach((s, idx) => {
    ctx.save();
    ctx.fillStyle = idx === 1 ? P.butterDeep : P.inkPencil;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.arc(s.x, s.y, idx === 1 ? 1.3 : 1.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // Shadowed lunar hemisphere in translucent dusty blue-gray wash
  paintOrganicBlob(ctx, cx, cy, r, r, seed + 2, {
    fill: P.slateMid,
    bleedColor: P.slateLight,
    edgeColor: P.slateDeep,
    glazes: 4,
    baseAlpha: 0.2,
    edgeAlpha: 0.22,
    edgeWidth: 1.0,
    roughness: 0.08,
  });

  // Illuminated lunar portion using exact synodic terminator geometry
  const p = ((phaseFraction % 1) + 1) % 1;
  const illumination = (1 - Math.cos(2 * Math.PI * p)) / 2;

  if (illumination > 0.02) {
    const litPoly: Point2D[] = [];
    const steps = 28;
    const isWaxing = p < 0.5;
    // Term factor in [-1, 1]: -1 = New, 0 = Quarter, +1 = Full
    const k = -Math.cos(2 * Math.PI * p);

    if (isWaxing) {
      // Right outer limb from top (-pi/2) to bottom (+pi/2)
      for (let i = 0; i <= steps; i++) {
        const a = -Math.PI / 2 + (i / steps) * Math.PI;
        litPoly.push({
          x: cx + Math.cos(a) * r,
          y: cy + Math.sin(a) * r,
        });
      }
      // Terminator from bottom (+pi/2) back to top (-pi/2)
      for (let i = steps; i >= 0; i--) {
        const a = -Math.PI / 2 + (i / steps) * Math.PI;
        litPoly.push({
          x: cx - k * Math.cos(a) * r,
          y: cy + Math.sin(a) * r,
        });
      }
    } else {
      // Left outer limb from top (-pi/2) counter-clockwise to bottom (+pi/2)
      for (let i = 0; i <= steps; i++) {
        const a = -Math.PI / 2 - (i / steps) * Math.PI;
        litPoly.push({
          x: cx + Math.cos(a) * r,
          y: cy + Math.sin(a) * r,
        });
      }
      // Terminator from bottom (+pi/2) back to top (-pi/2)
      for (let i = steps; i >= 0; i--) {
        const a = -Math.PI / 2 + (i / steps) * Math.PI;
        litPoly.push({
          x: cx + k * Math.cos(a) * r,
          y: cy + Math.sin(a) * r,
        });
      }
    }

    // Clear shadow pigment slightly beneath lit moon face with ivory paper tone
    ctx.save();
    traceClosedPath(ctx, litPoly);
    ctx.globalAlpha = 0.88;
    ctx.fillStyle = P.paperIvory;
    ctx.fill();
    ctx.restore();

    paintWatercolorWash(ctx, litPoly, seed + 12, {
      fill: P.butterLight,
      bleedColor: P.butterMid,
      edgeColor: P.butterDeep,
      glazes: 4,
      baseAlpha: 0.25,
      edgeAlpha: 0.22,
      edgeWidth: 0.95,
      subdivisions: 1,
      roughness: 0.08,
    });

    // Subtle graphite pencil mare stipple inside lit region when >= quarter moon
    if (illumination >= 0.35) {
      const mareX = cx + (isWaxing ? r * 0.24 : -r * 0.24);
      const mareY = cy - r * 0.14;
      paintOrganicBlob(ctx, mareX, mareY, r * 0.22, r * 0.16, seed + 18, {
        fill: P.earthLight,
        glazes: 2,
        baseAlpha: 0.18,
      });
    }
  }

  // Delicate graphite pencil outer lunar contour
  drawPencilArc(ctx, cx, cy, r * (0.98 + (rng() - 0.5) * 0.02), 0.1, Math.PI * 1.95, seed + 25, {
    color: P.slateDeep,
    width: 0.95,
    alpha: 0.56,
  });
}
