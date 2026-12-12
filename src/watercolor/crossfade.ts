import { SceneState } from '../types/weather';
import {
  renderAnimatedSceneFrame,
  SceneSpriteBundle,
} from './watercolorEngine';

export const HORIZON_CROSSFADE_MS = 600;
export const VIGNETTE_CROSSFADE_MS = 300;

export interface CrossfadeState {
  prevBundle: SceneSpriteBundle;
  prevScene: SceneState;
  startMs: number;
  durationMs: number;
}

/**
 * Pure linear crossfade ramp in [0, 1].
 * Returns 1 immediately when prefers-reduced-motion is enabled or duration <= 0.
 */
export function computeCrossfadeAlpha(
  elapsedMs: number,
  durationMs: number,
  reducedMotion = false
): number {
  if (reducedMotion || durationMs <= 0) return 1;
  if (!Number.isFinite(elapsedMs)) return 1;
  if (elapsedMs <= 0) return 0;
  if (elapsedMs >= durationMs) return 1;
  return elapsedMs / durationMs;
}

export interface CrossfadeRenderOptions {
  ctx: CanvasRenderingContext2D;
  targetWidth: number;
  targetHeight: number;
  nextBundle: SceneSpriteBundle;
  nextScene: SceneState;
  elapsedSec: number;
  crossfade: CrossfadeState | null;
  nowMs: number;
  reducedMotion: boolean;
  ensureScratchCtx: (
    w: number,
    h: number
  ) => { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null;
  onComplete: () => void;
}

/**
 * Renders prevBundle then nextBundle with globalAlpha ramp inside the single shared ticker loop.
 * Never produces a blank frame and releases scratch state once completed.
 */
export function renderCrossfadeFrame(options: CrossfadeRenderOptions): void {
  const {
    ctx,
    targetWidth,
    targetHeight,
    nextBundle,
    nextScene,
    elapsedSec,
    crossfade,
    nowMs,
    reducedMotion,
    ensureScratchCtx,
    onComplete,
  } = options;

  if (!crossfade) {
    renderAnimatedSceneFrame(ctx, nextBundle, nextScene, elapsedSec);
    return;
  }

  const prevStatic = crossfade.prevBundle.staticBase;
  if (!prevStatic || prevStatic.width <= 0 || prevStatic.height <= 0) {
    onComplete();
    renderAnimatedSceneFrame(ctx, nextBundle, nextScene, elapsedSec);
    return;
  }

  const alpha = computeCrossfadeAlpha(
    nowMs - crossfade.startMs,
    crossfade.durationMs,
    reducedMotion
  );

  if (alpha >= 1) {
    onComplete();
    renderAnimatedSceneFrame(ctx, nextBundle, nextScene, elapsedSec);
    return;
  }

  // Draw previous bundle at full opacity first so t=0 never blanks
  renderAnimatedSceneFrame(ctx, crossfade.prevBundle, crossfade.prevScene, elapsedSec);

  if (alpha <= 0) {
    return;
  }

  const scratch = ensureScratchCtx(targetWidth, targetHeight);
  if (!scratch) {
    onComplete();
    renderAnimatedSceneFrame(ctx, nextBundle, nextScene, elapsedSec);
    return;
  }

  renderAnimatedSceneFrame(scratch.ctx, nextBundle, nextScene, elapsedSec);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = alpha;
  ctx.drawImage(scratch.canvas, 0, 0);
  ctx.restore();
}
