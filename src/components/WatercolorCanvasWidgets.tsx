import { useEffect, useRef, useState } from 'react';
import { FLAGS } from '../config/flags';
import { scrubStore } from '../state/scrubStore';
import { SceneState, TimeOfDayTone } from '../types/weather';
import {
  CrossfadeState,
  renderCrossfadeFrame,
  VIGNETTE_CROSSFADE_MS,
} from '../watercolor/crossfade';
import { paintQueue, PaintPriority } from '../watercolor/paintQueue';
import { resolveScrubBundle } from '../watercolor/scrubBundleController';
import { recordScrubFrameMs, sampleInterpolatedScene } from '../watercolor/scrubScene';
import { subscribe } from '../watercolor/ticker';
import { AmbientFrame } from './AmbientFrame';
import { ArtErrorBoundary } from './ArtErrorBoundary';
import {
  cancelSceneBundleBuild,
  getCachedCanvasIfPresent,
  getHeroMaxDpr,
  getOrCreateCachedCanvas,
  getOrCreateSceneLayerBundle,
  onSceneBundleComplete,
  paintDetailStaticLayer,
  paintForecastStaticLayerFromScene,
  paintForecastWashPlaceholder,
  paintLunarPhaseOrb,
  SceneSpriteBundle,
} from '../watercolor/watercolorEngine';
import {
  DetailSymbolType,
  detailIconCacheKey,
  iconCacheKey,
  mapSceneToCondition,
  quantizeMoonBucket,
  quantizeSceneCacheKey,
  quantizeSunBucket,
} from '../watercolor/watercolorTypes';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

interface HeroIllustrationProps {
  scene: SceneState;
  conditionLabel: string;
  width?: number;
  height?: number;
  className?: string;
  scenesByHour?: readonly SceneState[];
}

export function WatercolorHeroIllustration(props: HeroIllustrationProps) {
  const width = props.width ?? 148;
  const height = props.height ?? 114;
  return (
    <ArtErrorBoundary
      artId="hero-vignette"
      width={width}
      height={height}
      rounded="full"
      className={`shrink-0 ${props.className ?? ''}`}
    >
      {FLAGS.ambientV2 ? (
        <AmbientFrame {...props} />
      ) : (
        <LegacyWatercolorHeroIllustration {...props} />
      )}
    </ArtErrorBoundary>
  );
}

function LegacyWatercolorHeroIllustration({
  scene,
  conditionLabel,
  width = 148,
  height = 114,
  className = '',
  scenesByHour,
}: HeroIllustrationProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const sceneKey = quantizeSceneCacheKey(scene);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const scenesByHourRef = useRef(scenesByHour);
  scenesByHourRef.current = scenesByHour;

  const activeBundleRef = useRef<{
    key: string;
    bundle: SceneSpriteBundle;
    scene: SceneState;
  } | null>(null);
  const crossfadeRef = useRef<CrossfadeState | null>(null);
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, getHeroMaxDpr());
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    let disposed = false;
    let scrubToken = 0;
    let cancelPendingScrubBg: (() => void) | null = null;
    let unsubStaticComplete: (() => void) | null = null;

    const ensureScratchCtx = (w: number, h: number) => {
      let sc = scratchCanvasRef.current;
      if (!sc) {
        sc = document.createElement('canvas');
        scratchCanvasRef.current = sc;
      }
      if (sc.width !== w) sc.width = w;
      if (sc.height !== h) sc.height = h;
      const sctx = sc.getContext('2d');
      if (!sctx) return null;
      return { canvas: sc, ctx: sctx };
    };

    const finishCrossfade = () => {
      crossfadeRef.current = null;
      if (scratchCanvasRef.current) {
        scratchCanvasRef.current.width = 0;
        scratchCanvasRef.current.height = 0;
        scratchCanvasRef.current = null;
      }
    };

    const resolveTargetScene = (): {
      target: SceneState;
      isScrubActive: boolean;
      isScrubbing: boolean;
    } => {
      if (FLAGS.scrubV2) {
        const snap = scrubStore.getSnapshot();
        const hourlyScenes = scenesByHourRef.current;
        if (
          snap.mode !== 'idle' &&
          snap.t !== null &&
          hourlyScenes &&
          hourlyScenes.length > 0
        ) {
          const sampled = sampleInterpolatedScene(hourlyScenes, snap.t);
          if (sampled) {
            return {
              target: sampled,
              isScrubActive: true,
              isScrubbing: snap.mode === 'scrubbing',
            };
          }
        }
      }
      return {
        target: sceneRef.current,
        isScrubActive: false,
        isScrubbing: false,
      };
    };

    const activateBundle = (
      nextKey: string,
      nextBundle: SceneSpriteBundle,
      nextScene: SceneState,
      allowCrossfade: boolean
    ) => {
      const prevActive = activeBundleRef.current;
      if (
        prevActive &&
        prevActive.key !== nextKey &&
        !prevActive.bundle.complete
      ) {
        cancelSceneBundleBuild(prevActive.bundle);
      }

      if (
        allowCrossfade &&
        !reducedMotion &&
        prevActive &&
        prevActive.key !== nextKey &&
        prevActive.bundle.staticBase &&
        prevActive.bundle.staticBase.width > 0
      ) {
        crossfadeRef.current = {
          prevBundle: prevActive.bundle,
          prevScene: prevActive.scene,
          startMs: performance.now(),
          durationMs: VIGNETTE_CROSSFADE_MS,
        };
      } else if (!prevActive || prevActive.key !== nextKey) {
        crossfadeRef.current = null;
      }

      activeBundleRef.current = {
        key: nextKey,
        bundle: nextBundle,
        scene: nextScene,
      };
    };

    const drawFrame = (elapsedSec: number) => {
      const active = activeBundleRef.current;
      if (!active) return;
      const isScrubActive =
        FLAGS.scrubV2 && scrubStore.getSnapshot().mode !== 'idle';
      const t0 = isScrubActive ? performance.now() : 0;
      renderCrossfadeFrame({
        ctx,
        targetWidth: targetW,
        targetHeight: targetH,
        nextBundle: active.bundle,
        nextScene: active.scene,
        elapsedSec,
        crossfade: crossfadeRef.current,
        nowMs: performance.now(),
        reducedMotion,
        ensureScratchCtx,
        onComplete: finishCrossfade,
      });
      if (isScrubActive) {
        recordScrubFrameMs(Math.max(0, performance.now() - t0));
      }
    };

    const syncBundleForCurrentState = () => {
      const { target, isScrubActive, isScrubbing } = resolveTargetScene();
      const myToken = ++scrubToken;
      cancelPendingScrubBg?.();
      cancelPendingScrubBg = null;

      if (!FLAGS.scrubV2 || !isScrubActive) {
        const nextCompositeKey = quantizeSceneCacheKey(
          target,
          `hero:${width}x${height}:dpr${Math.min(dpr || 1, getHeroMaxDpr())}`
        );
        const layerBundle = getOrCreateSceneLayerBundle(
          target,
          width,
          height,
          dpr,
          'hero'
        );
        if (!layerBundle) return;
        activateBundle(
          nextCompositeKey,
          layerBundle,
          target,
          FLAGS.artV2 || FLAGS.scrubV2
        );
        if (reducedMotion) {
          drawFrame(1.4);
          unsubStaticComplete?.();
          unsubStaticComplete = !layerBundle.complete
            ? onSceneBundleComplete(layerBundle, () => drawFrame(1.4))
            : null;
        }
        return;
      }

      const resolved = resolveScrubBundle({
        targetScene: target,
        width,
        height,
        dpr,
        variant: 'hero',
        currentActive: activeBundleRef.current,
        isScrubActive,
        isScrubbing,
        isCurrent: () => !disposed && scrubToken === myToken,
        onBackgroundReady: (readyBundle, readyKey, readyScene) => {
          if (disposed || scrubToken !== myToken) return;
          activateBundle(readyKey, readyBundle, readyScene, true);
          if (reducedMotion) {
            drawFrame(1.4);
          }
        },
      });
      cancelPendingScrubBg = resolved.pendingCancel;
      const prev = activeBundleRef.current;
      if (
        resolved.bundle &&
        (!prev || resolved.key !== prev.key || resolved.bundle !== prev.bundle)
      ) {
        activateBundle(resolved.key, resolved.bundle, target, true);
        if (reducedMotion) {
          drawFrame(1.4);
        }
      } else if (reducedMotion && prev && !prev.bundle.complete) {
        unsubStaticComplete?.();
        unsubStaticComplete = onSceneBundleComplete(prev.bundle, () =>
          drawFrame(1.4)
        );
      }
    };

    syncBundleForCurrentState();

    const unsubScrub = FLAGS.scrubV2
      ? scrubStore.subscribe(() => {
          if (!disposed) {
            syncBundleForCurrentState();
          }
        })
      : undefined;

    if (reducedMotion) {
      return () => {
        disposed = true;
        unsubScrub?.();
        unsubStaticComplete?.();
        cancelPendingScrubBg?.();
        const active = activeBundleRef.current;
        if (active && !active.bundle.complete) {
          cancelSceneBundleBuild(active.bundle);
        }
      };
    }

    drawFrame(document.hidden ? 1.4 : 0);
    const unsubTicker = subscribe(drawFrame, {
      maxFps: 24,
      pauseWhenOffscreen: canvas,
    });

    return () => {
      disposed = true;
      unsubTicker();
      unsubScrub?.();
      unsubStaticComplete?.();
      cancelPendingScrubBg?.();
      const active = activeBundleRef.current;
      if (active && !active.bundle.complete) {
        cancelSceneBundleBuild(active.bundle);
      }
    };
  }, [sceneKey, reducedMotion, width, height]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`${conditionLabel} suluboya çizimi`}
      style={{ width, height }}
      className={`shrink-0 select-none ${className}`}
    />
  );
}

interface ForecastCanvasProps {
  scene: SceneState;
  size?: number;
  label: string;
  className?: string;
  priority?: PaintPriority;
}

export function WatercolorForecastCanvas(props: ForecastCanvasProps) {
  const size = props.size ?? 46;
  return (
    <ArtErrorBoundary
      artId="forecast-icon"
      width={size}
      height={size}
      rounded="full"
      className={`shrink-0 ${props.className ?? ''}`}
    >
      <WatercolorForecastCanvasInner {...props} />
    </ArtErrorBoundary>
  );
}

function useIconSettle(cacheKey: string, reducedMotion: boolean) {
  const [settling, setSettling] = useState(false);
  const prevKeyRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => () => clearTimer(), []);

  return {
    settling,
    beginCacheMiss: () => {
      clearTimer();
      prevKeyRef.current = cacheKey;
      if (!reducedMotion) {
        setSettling(true);
      }
    },
    completeCacheMiss: () => {
      clearTimer();
      setSettling(false);
    },
    triggerQuickSettle: () => {
      const prev = prevKeyRef.current;
      prevKeyRef.current = cacheKey;
      if (reducedMotion || prev === null || prev === cacheKey) {
        clearTimer();
        setSettling(false);
        return;
      }
      clearTimer();
      setSettling(true);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setSettling(false);
      }, 24);
    },
  };
}

function WatercolorForecastCanvasInner({
  scene,
  size = 46,
  label,
  className = '',
  priority = 'near',
}: ForecastCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const paintTokenRef = useRef(0);
  const reducedMotion = usePrefersReducedMotion();
  const condition = mapSceneToCondition(scene);
  const sunBucket = quantizeSunBucket(scene.sunElevation);
  const moonBucket = quantizeMoonBucket(scene.moonPhase);
  const cacheKey = FLAGS.artV2
    ? iconCacheKey(condition, scene.isDay, scene.paperTone, sunBucket, size, moonBucket)
    : quantizeSceneCacheKey(scene, `forecast3x:${size}`);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const settle = useIconSettle(cacheKey, reducedMotion);
  const settleRef = useRef(settle);
  settleRef.current = settle;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const supersample = 3;
    const targetW = Math.round(size * supersample);
    const targetH = Math.round(size * supersample);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    const activeScene = sceneRef.current;

    if (!FLAGS.artV2) {
      const cached = getOrCreateCachedCanvas(
        cacheKey,
        size,
        size,
        supersample,
        (c, w, h) => paintForecastStaticLayerFromScene(c, w, h, activeScene, size)
      );

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (cached) {
        ctx.drawImage(cached, 0, 0);
      }
      settleRef.current.triggerQuickSettle();
      return;
    }

    const token = ++paintTokenRef.current;
    let disposed = false;

    const existing = getCachedCanvasIfPresent(cacheKey);
    if (existing) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(existing, 0, 0);
      settleRef.current.triggerQuickSettle();
      return;
    }

    // Immediate pale single-wash placeholder on cache miss
    settleRef.current.beginCacheMiss();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(supersample, supersample);
    paintForecastWashPlaceholder(ctx, size, size);
    ctx.restore();

    const cancelQueued = paintQueue.enqueue<HTMLCanvasElement | null>({
      key: cacheKey,
      priority,
      token,
      isCurrent: () => !disposed && paintTokenRef.current === token,
      job: () =>
        getOrCreateCachedCanvas(
          cacheKey,
          size,
          size,
          supersample,
          (c, w, h) => paintForecastStaticLayerFromScene(c, w, h, activeScene, size)
        ),
      onComplete: (painted) => {
        if (!painted || disposed || paintTokenRef.current !== token) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(painted, 0, 0);
        settleRef.current.completeCacheMiss();
      },
    });

    return () => {
      disposed = true;
      cancelQueued();
    };
  }, [cacheKey, size, priority]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      data-settling={settle.settling ? 'true' : undefined}
      style={{ width: size, height: size }}
      className={`shrink-0 select-none watercolor-icon-transition ${className}`}
    />
  );
}

interface DetailSymbolProps {
  symbol: DetailSymbolType;
  label: string;
  size?: number;
  paperTone?: TimeOfDayTone;
  className?: string;
}

export function WatercolorDetailSymbol(props: DetailSymbolProps) {
  const size = props.size ?? 28;
  return (
    <ArtErrorBoundary
      artId="detail-symbol"
      width={size}
      height={size}
      rounded="full"
      className={`shrink-0 ${props.className ?? ''}`}
    >
      <WatercolorDetailSymbolInner {...props} />
    </ArtErrorBoundary>
  );
}

function WatercolorDetailSymbolInner({
  symbol,
  label,
  size = 28,
  paperTone = 'day',
  className = '',
}: DetailSymbolProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const cacheKey = FLAGS.artV2
    ? detailIconCacheKey(symbol, paperTone, size)
    : `detail3x:${symbol}:${paperTone}:${size}`;
  const settle = useIconSettle(cacheKey, reducedMotion);
  const settleRef = useRef(settle);
  settleRef.current = settle;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const supersample = 3;
    const targetW = Math.round(size * supersample);
    const targetH = Math.round(size * supersample);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    const cached = getOrCreateCachedCanvas(
      cacheKey,
      size,
      size,
      supersample,
      (c, w, h) => paintDetailStaticLayer(c, w, h, symbol, paperTone, size)
    );

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (cached) {
      ctx.drawImage(cached, 0, 0);
    }
    settleRef.current.triggerQuickSettle();
  }, [cacheKey, symbol, size, paperTone]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      data-settling={settle.settling ? 'true' : undefined}
      style={{ width: size, height: size }}
      className={`shrink-0 select-none watercolor-icon-transition ${className}`}
    />
  );
}

interface LunarCanvasProps {
  phaseFraction: number;
  phaseName: string;
  size?: number;
  paperTone?: TimeOfDayTone;
  className?: string;
}

export function WatercolorLunarCanvas(props: LunarCanvasProps) {
  const size = props.size ?? 76;
  return (
    <ArtErrorBoundary
      artId="lunar-canvas"
      width={size}
      height={size}
      rounded="full"
      className={`shrink-0 ${props.className ?? ''}`}
    >
      <WatercolorLunarCanvasInner {...props} />
    </ArtErrorBoundary>
  );
}

function WatercolorLunarCanvasInner({
  phaseFraction,
  phaseName,
  size = 76,
  paperTone = 'day',
  className = '',
}: LunarCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const quantized = Math.round(phaseFraction * 32);
  const lunarKey = `lunar:${quantized}:${paperTone}:${size}`;
  const settle = useIconSettle(lunarKey, reducedMotion);
  const settleRef = useRef(settle);
  settleRef.current = settle;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(size * dpr);
    const targetH = Math.round(size * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    const cached = getOrCreateCachedCanvas(
      `${lunarKey}:${dpr}`,
      size,
      size,
      dpr,
      (c, w, h) => paintLunarPhaseOrb(c, w, h, phaseFraction, paperTone)
    );

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (cached) {
      ctx.drawImage(cached, 0, 0);
    }
    settleRef.current.triggerQuickSettle();
  }, [lunarKey, phaseFraction, size, paperTone]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`${phaseName} suluboya ay çizimi`}
      data-settling={settle.settling ? 'true' : undefined}
      style={{ width: size, height: size }}
      className={`shrink-0 select-none watercolor-icon-transition ${className}`}
    />
  );
}
