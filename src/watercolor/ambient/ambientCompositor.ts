import {
  AMBIENT_LOOP_PERIOD_SEC,
  AmbientLayerSpec,
  AmbientLevel,
  AmbientSpec,
  evaluateStormFlash,
  filterActiveLayersForLevel,
} from './ambientSpec';
import {
  AmbientSpriteBank,
  AmbientSpriteSheet,
  BIRD_FRAME_COUNT,
  RIPPLE_FRAME_COUNT,
} from './ambientPainter';

const TWO_PI = Math.PI * 2;
const STEP_FPS = 8;
const STEP_TICKS_PER_LOOP = AMBIENT_LOOP_PERIOD_SEC * STEP_FPS;

function drawSheetFrame(
  ctx: CanvasRenderingContext2D,
  sheet: AmbientSpriteSheet,
  frameIndex: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const safeFrame = ((frameIndex % sheet.frameCount) + sheet.frameCount) % sheet.frameCount;
  const sx = Math.round(safeFrame * sheet.tileWidthCss * sheet.dpr);
  const sw = Math.round(sheet.tileWidthCss * sheet.dpr);
  const sh = Math.round(sheet.tileHeightCss * sheet.dpr);
  if (sw <= 0 || sh <= 0 || sx + sw > sheet.canvas.width || sh > sheet.canvas.height) {
    return;
  }
  ctx.drawImage(sheet.canvas, sx, 0, sw, sh, dx, dy, dw, dh);
}

function renderLayer(
  ctx: CanvasRenderingContext2D,
  layer: AmbientLayerSpec,
  bank: AmbientSpriteBank,
  w: number,
  h: number,
  u: number,
  uStepped: number,
  stepTick: number
): void {
  switch (layer.kind) {
    case 'cloudShadow': {
      const sheet = bank.cloudShadow;
      if (!sheet || sheet.canvas.width <= 0) return;
      const dw = sheet.tileWidthCss * 0.72;
      const dh = sheet.tileHeightCss * 0.72;
      for (let i = 0; i < layer.count; i++) {
        const phase = (u * layer.cyclesPerLoop + i / Math.max(1, layer.count)) % 1;
        const fade = Math.sin(phase * Math.PI);
        const x = w * (0.08 + phase * 0.84) - dw * 0.5;
        const y = h * (0.62 + (i % 2) * 0.12) - dh * 0.5;
        ctx.save();
        ctx.globalAlpha = 0.28 * fade;
        drawSheetFrame(ctx, sheet, 0, x, y, dw, dh);
        ctx.restore();
      }
      break;
    }

    case 'birds': {
      const sheet = bank.birds;
      if (!sheet || sheet.canvas.width <= 0) return;
      for (let i = 0; i < layer.count; i++) {
        const phase = (uStepped * layer.cyclesPerLoop + i * 0.24) % 1;
        const fade = Math.sin(phase * Math.PI);
        const scale = 0.44 + (i % 2) * 0.1;
        const dw = sheet.tileWidthCss * scale;
        const dh = sheet.tileHeightCss * scale;
        const x = w * (0.12 + phase * 0.76) - dw * 0.5;
        const y =
          h * (0.24 + (i % 3) * 0.08) +
          Math.sin((u * 2 + i * 0.35) * TWO_PI) * 3.5 -
          dh * 0.5;
        // 8 fps stepped wing flap cycle (48 cycles/24s = 2 Hz)
        const flapIndex =
          Math.floor((stepTick / STEP_TICKS_PER_LOOP) * 48 + i) % BIRD_FRAME_COUNT;
        ctx.save();
        ctx.globalAlpha = 0.72 * fade;
        drawSheetFrame(ctx, sheet, flapIndex, x, y, dw, dh);
        ctx.restore();
      }
      break;
    }

    case 'shootingStar': {
      const sheet = bank.shootingStar;
      if (!sheet || sheet.canvas.width <= 0) return;
      // Clear night shooting star strictly inside u in [0.62, 0.68] (1/loop)
      if (u < 0.62 || u > 0.68) return;
      const p = (u - 0.62) / 0.06;
      const fade = Math.sin(p * Math.PI);
      const dw = sheet.tileWidthCss * 0.78;
      const dh = sheet.tileHeightCss * 0.78;
      const x = w * (0.26 + p * 0.46) - dw * 0.5;
      const y = h * (0.4 - p * 0.22) - dh * 0.5;
      ctx.save();
      ctx.globalAlpha = 0.9 * fade;
      drawSheetFrame(ctx, sheet, 0, x, y, dw, dh);
      ctx.restore();
      break;
    }

    case 'parallaxClouds': {
      const sheet = bank.parallaxClouds;
      if (!sheet || sheet.canvas.width <= 0) return;
      const isFar = layer.variant === 'far';
      const scale = isFar ? 0.58 : 0.84;
      const dw = sheet.tileWidthCss * scale;
      const dh = sheet.tileHeightCss * scale;
      for (let i = 0; i < layer.count; i++) {
        const phase = (u * layer.cyclesPerLoop + i / Math.max(1, layer.count)) % 1;
        const fade = Math.sin(phase * Math.PI);
        const x = w * (0.08 + phase * 0.84) - dw * 0.5;
        const y =
          h * ((isFar ? 0.23 : 0.34) + (i % 2) * 0.09) +
          Math.sin((phase + i * 0.3) * TWO_PI) * 2 -
          dh * 0.5;
        ctx.save();
        ctx.globalAlpha = fade * (isFar ? 0.36 : 0.54);
        drawSheetFrame(ctx, sheet, 0, x, y, dw, dh);
        ctx.restore();
      }
      break;
    }

    case 'mistTrees': {
      const sheet = bank.mistTrees;
      if (!sheet || sheet.canvas.width <= 0) return;
      const isFar = layer.variant === 'far';
      const dw = sheet.tileWidthCss * (isFar ? 0.85 : 1.0);
      const dh = sheet.tileHeightCss * (isFar ? 0.85 : 1.0);
      for (let i = 0; i < layer.count; i++) {
        const drift = Math.sin((u * layer.cyclesPerLoop + i / Math.max(1, layer.count)) * TWO_PI) * 11;
        const breathe = 0.5 + 0.5 * Math.sin((u * 2 + i * 0.4) * TWO_PI);
        const x = w * (0.28 + i * 0.19) + drift - dw * 0.5;
        const y = h * ((isFar ? 0.46 : 0.56) + (i % 2) * 0.1) - dh * 0.5;
        ctx.save();
        ctx.globalAlpha = (isFar ? 0.24 : 0.36) + 0.14 * breathe;
        drawSheetFrame(ctx, sheet, 0, x, y, dw, dh);
        ctx.restore();
      }
      break;
    }

    case 'ripples': {
      const sheet = bank.ripples;
      if (!sheet || sheet.canvas.width <= 0) return;
      const dw = sheet.tileWidthCss * 0.52;
      const dh = sheet.tileHeightCss * 0.52;
      for (let i = 0; i < layer.count; i++) {
        const phase = (uStepped * layer.cyclesPerLoop + i / Math.max(1, layer.count)) % 1;
        const frameIdx = Math.floor(phase * RIPPLE_FRAME_COUNT) % RIPPLE_FRAME_COUNT;
        const fade = Math.sin(phase * Math.PI);
        const x = w * (0.18 + ((i * 0.37) % 0.64)) - dw * 0.5;
        const y = h * (0.68 + (i % 3) * 0.065) - dh * 0.5;
        ctx.save();
        ctx.globalAlpha = 0.62 * fade;
        drawSheetFrame(ctx, sheet, frameIdx, x, y, dw, dh);
        ctx.restore();
      }
      break;
    }

    case 'drips': {
      if (layer.variant === 'slantedRain') {
        const sheet = bank.slantedRain;
        if (!sheet || sheet.canvas.width <= 0) return;
        const slant = layer.slantRad ?? 0.24;
        const dw = sheet.tileWidthCss * 0.56;
        const dh = sheet.tileHeightCss * 0.56;
        const fallSpan = h * 0.68;
        for (let i = 0; i < layer.count; i++) {
          const phase = (u * layer.cyclesPerLoop + ((i * 0.6180339) % 1)) % 1;
          const fade = Math.sin(phase * Math.PI);
          const dxSlant = Math.tan(slant) * phase * fallSpan;
          const x = w * (0.12 + ((i * 0.29) % 0.72)) + dxSlant;
          const y = h * 0.14 + phase * fallSpan;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(-slant);
          ctx.globalAlpha = 0.52 * fade;
          drawSheetFrame(ctx, sheet, 0, -dw * 0.5, -dh * 0.5, dw, dh);
          ctx.restore();
        }
      } else {
        const sheet = bank.drips;
        if (!sheet || sheet.canvas.width <= 0) return;
        const dw = sheet.tileWidthCss * 0.54;
        const dh = sheet.tileHeightCss * 0.54;
        for (let i = 0; i < layer.count; i++) {
          const phase = (u * layer.cyclesPerLoop + i / Math.max(1, layer.count)) % 1;
          const fade = Math.sin(phase * Math.PI);
          const x = w * (0.2 + ((i * 0.23) % 0.6)) - dw * 0.5;
          const y = h * 0.2 + phase * h * 0.56 - dh * 0.5;
          ctx.save();
          ctx.globalAlpha = 0.56 * fade;
          drawSheetFrame(ctx, sheet, 0, x, y, dw, dh);
          ctx.restore();
        }
      }
      break;
    }

    case 'snowFar':
    case 'snowNear': {
      const sheet = bank[layer.kind];
      if (!sheet || sheet.canvas.width <= 0) return;
      const isNear = layer.kind === 'snowNear';
      const dw = sheet.tileWidthCss * (isNear ? 0.66 : 0.58);
      const dh = sheet.tileHeightCss * (isNear ? 0.66 : 0.58);
      for (let i = 0; i < layer.count; i++) {
        const phase = (u * layer.cyclesPerLoop + ((i * 0.381966) % 1)) % 1;
        const fade = Math.sin(phase * Math.PI);
        const swayX = Math.sin((u * 2 + i * 0.25) * TWO_PI) * (isNear ? 6.5 : 3.2);
        const x = w * (0.14 + ((i * 0.31) % 0.72)) + swayX - dw * 0.5;
        const y = h * 0.14 + phase * h * 0.68 - dh * 0.5;
        ctx.save();
        ctx.globalAlpha = (isNear ? 0.78 : 0.48) * fade;
        drawSheetFrame(ctx, sheet, 0, x, y, dw, dh);
        ctx.restore();
      }
      break;
    }

    case 'stormPulse': {
      const sheet = bank.stormPulse;
      if (!sheet || sheet.canvas.width <= 0) return;
      const dw = sheet.tileWidthCss * 0.88;
      const dh = sheet.tileHeightCss * 0.88;
      for (let i = 0; i < layer.count; i++) {
        const pulse = 0.5 + 0.5 * Math.sin((u * layer.cyclesPerLoop + i * 0.5) * TWO_PI);
        const x = w * (0.34 + i * 0.32) - dw * 0.5;
        const y = h * (0.3 + i * 0.06) - dh * 0.5;
        ctx.save();
        ctx.globalAlpha = 0.24 + pulse * 0.22;
        drawSheetFrame(ctx, sheet, 0, x, y, dw, dh);
        ctx.restore();
      }
      break;
    }

    case 'bigSway': {
      const sheet = bank.bigSway;
      if (!sheet || sheet.canvas.width <= 0) return;
      const dw = sheet.tileWidthCss * 0.5;
      const dh = sheet.tileHeightCss * 0.5;
      for (let i = 0; i < layer.count; i++) {
        const phase = (uStepped * layer.cyclesPerLoop + i / Math.max(1, layer.count)) % 1;
        const fade = Math.sin(phase * Math.PI);
        const x = w * (0.16 + phase * 0.68);
        const y = h * (0.42 + (i % 3) * 0.12) + Math.sin(phase * TWO_PI + i) * 6.5;
        const rot = Math.sin(phase * TWO_PI + i) * 0.52;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.globalAlpha = 0.65 * fade;
        drawSheetFrame(ctx, sheet, 0, -dw * 0.5, -dh * 0.5, dw, dh);
        ctx.restore();
      }
      break;
    }

    case 'sunDrift': {
      const sheet = bank.sunDrift;
      if (!sheet || sheet.canvas.width <= 0) return;
      const dw = sheet.tileWidthCss * 0.82;
      const dh = sheet.tileHeightCss * 0.82;
      for (let i = 0; i < layer.count; i++) {
        const angle = (u * layer.cyclesPerLoop + i / Math.max(1, layer.count)) * TWO_PI;
        const x = w * 0.44 + Math.cos(angle) * (5.5 + i * 3.5) - dw * 0.5;
        const y = h * 0.42 + Math.sin(angle) * (3.5 + i * 2.2) - dh * 0.5;
        ctx.save();
        ctx.globalAlpha = 0.26 + 0.16 * (0.5 + 0.5 * Math.sin(angle));
        drawSheetFrame(ctx, sheet, 0, x, y, dw, dh);
        ctx.restore();
      }
      break;
    }
  }
}

/**
 * Draws active ambient layers onto an already-painted base frame strictly via drawImage + transforms.
 * Returns the list of rendered layer kinds for telemetry.
 */
export function renderAmbientOverlays(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  elapsedSec: number;
  spec: AmbientSpec;
  level: AmbientLevel;
  reducedMotion: boolean;
  bank: AmbientSpriteBank;
}): AmbientLayerSpec['kind'][] {
  const { ctx, width, height, dpr, elapsedSec, spec, level, reducedMotion, bank } = params;
  const activeLayers = filterActiveLayersForLevel(spec, level);
  const tMod =
    ((elapsedSec % AMBIENT_LOOP_PERIOD_SEC) + AMBIENT_LOOP_PERIOD_SEC) %
    AMBIENT_LOOP_PERIOD_SEC;
  const u = tMod / AMBIENT_LOOP_PERIOD_SEC;
  const stepTick = Math.floor(u * STEP_TICKS_PER_LOOP) % STEP_TICKS_PER_LOOP;
  const uStepped = stepTick / STEP_TICKS_PER_LOOP;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  for (const layer of activeLayers) {
    renderLayer(ctx, layer, bank, width, height, u, uStepped, stepTick);
  }

  // Photosensitivity-safe regional cloud flash (disabled on L1+ & reduced motion)
  const flashEval = evaluateStormFlash(spec.flash, tMod, level, reducedMotion);
  if (flashEval.active && bank.flashWash && bank.flashWash.canvas.width > 0) {
    const maxArea = width * height * flashEval.areaFrac;
    const aspect = 64 / 44;
    const targetH = Math.min(height * 0.45, Math.sqrt(maxArea / aspect));
    const targetW = targetH * aspect;
    ctx.save();
    ctx.globalAlpha = flashEval.alpha;
    drawSheetFrame(
      ctx,
      bank.flashWash,
      0,
      width * 0.5 - targetW * 0.5,
      height * 0.36 - targetH * 0.5,
      targetW,
      targetH
    );
    ctx.restore();
  }

  ctx.restore();
  return activeLayers.map((l) => l.kind);
}
