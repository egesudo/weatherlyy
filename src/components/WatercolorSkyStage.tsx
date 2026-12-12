import { useEffect, useRef, useState } from 'react';
import { FLAGS } from '../config/flags';
import { scrubStore } from '../state/scrubStore';
import { HourlyPoint, SceneState, TimeOfDayTone } from '../types/weather';
import { AMBIENT_STATIC_ELAPSED_SEC } from '../watercolor/ambient/ambientSpec';
import {
  CrossfadeState,
  HORIZON_CROSSFADE_MS,
  renderCrossfadeFrame,
} from '../watercolor/crossfade';
import { scheduleForecastPrewarm } from '../watercolor/forecastPrewarm';
import { resolveScrubBundle } from '../watercolor/scrubBundleController';
import { recordScrubFrameMs, sampleInterpolatedScene } from '../watercolor/scrubScene';
import { subscribe } from '../watercolor/ticker';
import {
  cancelSceneBundleBuild,
  getHeroMaxDpr,
  getOrCreateSceneLayerBundle,
  onSceneBundleComplete,
  SceneSpriteBundle,
} from '../watercolor/watercolorEngine';
import { quantizeSceneCacheKey } from '../watercolor/watercolorTypes';
import { ArtErrorBoundary } from './ArtErrorBoundary';
import { usePrefersReducedMotion } from './WatercolorCanvasWidgets';

function ArtBoomTrigger() {
  if (
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('debug') === 'boom'
  ) {
    throw new Error('Geliştirici test hatası (?debug=boom)');
  }
  return null;
}

interface WatercolorSkyStageProps {
  scene: SceneState;
  hourly?: HourlyPoint[];
  paperTone?: TimeOfDayTone;
  hasAmbientHero?: boolean;
  scenesByHour?: readonly SceneState[];
}

export function WatercolorSkyStage({
  scene,
  hourly,
  paperTone,
  hasAmbientHero = true,
  scenesByHour,
}: WatercolorSkyStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(max-width: 639px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setIsNarrowViewport(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const staticForAmbientSmallViewport =
    FLAGS.ambientV2 && isNarrowViewport && hasAmbientHero;
  const sceneKey = quantizeSceneCacheKey(scene);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const scenesByHourRef = useRef(scenesByHour);
  scenesByHourRef.current = scenesByHour;

  const activeBundleRef = useRef<{
    key: string;
    bundle: SceneSpriteBundle;
    scene: SceneState;
    dpr: number;
  } | null>(null);
  const crossfadeRef = useRef<CrossfadeState | null>(null);
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prewarmCancelRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const logicalW = 1024;
    const logicalH = 260;
    const dpr = Math.min(window.devicePixelRatio || 1, getHeroMaxDpr());
    const targetW = Math.round(logicalW * dpr);
    const targetH = Math.round(logicalH * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    let disposed = false;
    let scrubToken = 0;
    let cancelPendingScrubBg: (() => void) | null = null;
    let unsubStaticComplete: (() => void) | null = null;
    const staticElapsed = staticForAmbientSmallViewport
      ? AMBIENT_STATIC_ELAPSED_SEC
      : 2.0;
    const isStaticStage = reducedMotion || staticForAmbientSmallViewport;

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
        !isStaticStage &&
        prevActive &&
        prevActive.key !== nextKey &&
        prevActive.bundle.staticBase &&
        prevActive.bundle.staticBase.width > 0
      ) {
        crossfadeRef.current = {
          prevBundle: prevActive.bundle,
          prevScene: prevActive.scene,
          startMs: performance.now(),
          durationMs: HORIZON_CROSSFADE_MS,
        };
      } else if (!prevActive || prevActive.key !== nextKey) {
        crossfadeRef.current = null;
      }

      activeBundleRef.current = {
        key: nextKey,
        bundle: nextBundle,
        scene: nextScene,
        dpr,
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
        reducedMotion: isStaticStage,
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
          `horizon:${logicalW}x${logicalH}:dpr${Math.min(dpr || 1, getHeroMaxDpr())}`
        );
        const layerBundle = getOrCreateSceneLayerBundle(
          target,
          logicalW,
          logicalH,
          dpr,
          'horizon'
        );
        if (!layerBundle) return;
        activateBundle(
          nextCompositeKey,
          layerBundle,
          target,
          FLAGS.artV2 || FLAGS.scrubV2
        );
        if (isStaticStage) {
          drawFrame(staticElapsed);
          unsubStaticComplete?.();
          unsubStaticComplete = !layerBundle.complete
            ? onSceneBundleComplete(layerBundle, () => drawFrame(staticElapsed))
            : null;
        }
        return;
      }

      const resolved = resolveScrubBundle({
        targetScene: target,
        width: logicalW,
        height: logicalH,
        dpr,
        variant: 'horizon',
        currentActive: activeBundleRef.current,
        isScrubActive,
        isScrubbing,
        isCurrent: () => !disposed && scrubToken === myToken,
        onBackgroundReady: (readyBundle, readyKey, readyScene) => {
          if (disposed || scrubToken !== myToken) return;
          activateBundle(readyKey, readyBundle, readyScene, true);
          if (isStaticStage) {
            drawFrame(staticElapsed);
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
        if (isStaticStage) {
          drawFrame(staticElapsed);
        }
      } else if (isStaticStage && prev && !prev.bundle.complete) {
        unsubStaticComplete?.();
        unsubStaticComplete = onSceneBundleComplete(prev.bundle, () =>
          drawFrame(staticElapsed)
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

    if (isStaticStage) {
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

    drawFrame(document.hidden ? 2.0 : 0);
    const unsubTicker = subscribe(drawFrame, {
      maxFps: 30,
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
  }, [sceneKey, reducedMotion, staticForAmbientSmallViewport]);

  useEffect(() => {
    prewarmCancelRef.current?.();
    prewarmCancelRef.current = null;
    const active = activeBundleRef.current;
    if (!FLAGS.artV2 || !active || !hourly || hourly.length === 0) {
      return;
    }

    const cancelPrewarm = scheduleForecastPrewarm({
      currentBundle: active.bundle,
      currentScene: active.scene,
      hourly,
      paperTone: paperTone ?? active.scene.paperTone,
      width: 1024,
      height: 260,
      dpr: active.dpr,
      variant: 'horizon',
    });
    prewarmCancelRef.current = cancelPrewarm;

    return () => {
      cancelPrewarm();
      if (prewarmCancelRef.current === cancelPrewarm) {
        prewarmCancelRef.current = null;
      }
    };
  }, [sceneKey, hourly, paperTone]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative w-full overflow-hidden select-none"
    >
      <div className="relative mx-auto max-w-5xl px-4 sm:px-8">
        <div className="relative h-[136px] md:h-[210px] lg:h-[245px] w-full">
          <ArtErrorBoundary
            artId="sky-stage"
            width="100%"
            height="100%"
            rounded="card"
            className="h-full w-full"
          >
            <ArtBoomTrigger />
            <canvas
              ref={canvasRef}
              className="h-full w-full object-contain sm:object-cover opacity-95"
            />
          </ArtErrorBoundary>
        </div>
      </div>
    </div>
  );
}
