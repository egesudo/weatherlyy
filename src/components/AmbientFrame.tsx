import { useEffect, useRef } from 'react';
import { FLAGS } from '../config/flags';
import { scrubStore } from '../state/scrubStore';
import { SceneState } from '../types/weather';
import {
  CrossfadeState,
  renderCrossfadeFrame,
  VIGNETTE_CROSSFADE_MS,
} from '../watercolor/crossfade';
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
import { mapSceneToCondition, quantizeSceneCacheKey } from '../watercolor/watercolorTypes';
import {
  AMBIENT_STATIC_ELAPSED_SEC,
  AmbientLayerKind,
  AmbientLevel,
  AmbientSpec,
  getAmbientSpec,
} from '../watercolor/ambient/ambientSpec';
import {
  createAmbientGovernor,
  detectConnectionSaveData,
} from '../watercolor/ambient/ambientGovernor';
import {
  AmbientSpriteBank,
  getRequiredSpriteKeys,
  reportAmbientTelemetry,
  requestAmbientSprites,
} from '../watercolor/ambient/ambientPainter';
import { renderAmbientOverlays } from '../watercolor/ambient/ambientCompositor';
import { usePrefersReducedMotion } from './WatercolorCanvasWidgets';

export interface AmbientFrameTelemetry {
  level: AmbientLevel;
  lastFrameMs: number;
  p95FrameMs: number;
  activeLayers: AmbientLayerKind[];
}

export interface AmbientFrameProps {
  scene: SceneState;
  conditionLabel: string;
  width?: number;
  height?: number;
  className?: string;
  forcedLevel?: AmbientLevel | null;
  onTelemetry?: (info: AmbientFrameTelemetry) => void;
  scenesByHour?: readonly SceneState[];
}

export function AmbientFrame({
  scene,
  conditionLabel,
  width = 148,
  height = 114,
  className = '',
  forcedLevel = null,
  onTelemetry,
  scenesByHour,
}: AmbientFrameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const sceneKey = quantizeSceneCacheKey(scene);
  const condition = mapSceneToCondition(scene);

  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const scenesByHourRef = useRef(scenesByHour);
  scenesByHourRef.current = scenesByHour;
  const forcedLevelRef = useRef<AmbientLevel | null>(forcedLevel);
  forcedLevelRef.current = forcedLevel;
  const onTelemetryRef = useRef(onTelemetry);
  onTelemetryRef.current = onTelemetry;

  const governorRef = useRef<ReturnType<typeof createAmbientGovernor> | null>(null);
  if (!governorRef.current) {
    governorRef.current = createAmbientGovernor({
      reducedMotion,
      saveData: detectConnectionSaveData(),
      forcedLevel,
    });
  }

  const activeBundleRef = useRef<{
    key: string;
    bundle: SceneSpriteBundle;
    scene: SceneState;
  } | null>(null);
  const crossfadeRef = useRef<CrossfadeState | null>(null);
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const spriteBankRef = useRef<AmbientSpriteBank>({});
  const lastDrawnElapsedRef = useRef<number>(AMBIENT_STATIC_ELAPSED_SEC);

  useEffect(() => {
    const gov = governorRef.current;
    if (!gov) return;
    const isScrubbing =
      FLAGS.scrubV2 && scrubStore.getSnapshot().mode === 'scrubbing';
    const nextForced: AmbientLevel | null = isScrubbing
      ? forcedLevel !== null
        ? (Math.max(forcedLevel, 1) as AmbientLevel)
        : 1
      : forcedLevel;
    gov.setEnvironmentalFlags({
      reducedMotion,
      saveData: detectConnectionSaveData(),
      forcedLevel: nextForced,
    });
  }, [reducedMotion, forcedLevel]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gov = governorRef.current;
    if (!canvas || !gov) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, getHeroMaxDpr());
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    let disposed = false;
    let isOffscreen = false;
    let lastEmitTimestampMs = -Infinity;
    let scrubToken = 0;
    let cancelPendingScrubBg: (() => void) | null = null;
    let unsubStaticComplete: (() => void) | null = null;
    let cancelSpriteRequest: (() => void) | null = null;
    let currentSpec: AmbientSpec = getAmbientSpec(
      condition,
      sceneRef.current.isDay,
      sceneRef.current
    );
    let lastAmbientKey = '';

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

    const renderFrame = (elapsedSec: number, measureGovernor: boolean) => {
      const active = activeBundleRef.current;
      if (!active) return;
      const nowMs = performance.now();
      const govStateBefore = gov.getState();

      // Throttle to 15 fps in L2 without re-subscribing to ticker
      if (
        measureGovernor &&
        govStateBefore.maxFps > 0 &&
        govStateBefore.maxFps <= 15 &&
        nowMs - lastEmitTimestampMs < 1000 / 15 - 1.5
      ) {
        return;
      }
      lastEmitTimestampMs = nowMs;
      lastDrawnElapsedRef.current = elapsedSec;

      const t0 = performance.now();
      renderCrossfadeFrame({
        ctx,
        targetWidth: targetW,
        targetHeight: targetH,
        nextBundle: active.bundle,
        nextScene: active.scene,
        elapsedSec,
        crossfade: crossfadeRef.current,
        nowMs,
        reducedMotion,
        ensureScratchCtx,
        onComplete: finishCrossfade,
      });

      const renderedLayers = renderAmbientOverlays({
        ctx,
        width,
        height,
        dpr,
        elapsedSec,
        spec: currentSpec,
        level: govStateBefore.effectiveLevel,
        reducedMotion,
        bank: spriteBankRef.current,
      });

      const frameMs = Math.max(0, performance.now() - t0);
      if (FLAGS.scrubV2 && scrubStore.getSnapshot().mode !== 'idle') {
        recordScrubFrameMs(frameMs);
      }
      if (measureGovernor) {
        gov.recordFrame(frameMs, nowMs);
      }

      const after = gov.getState();
      reportAmbientTelemetry({
        enabled: true,
        level: after.effectiveLevel,
        lastFrameMs: frameMs,
        p95FrameMs: after.p95FrameMs,
        activeLayers: renderedLayers,
      });
      onTelemetryRef.current?.({
        level: after.effectiveLevel,
        lastFrameMs: frameMs,
        p95FrameMs: after.p95FrameMs,
        activeLayers: renderedLayers,
      });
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

    const syncAmbientSpritesForScene = (
      targetScene: SceneState,
      isScrubActive: boolean
    ) => {
      const targetCondition = mapSceneToCondition(targetScene);
      const nextAmbientKey = `${targetCondition}:${targetScene.paperTone}:${targetScene.isDay ? 1 : 0}:${Math.round(targetScene.wind)}`;
      if (nextAmbientKey === lastAmbientKey) return;
      lastAmbientKey = nextAmbientKey;

      currentSpec = getAmbientSpec(targetCondition, targetScene.isDay, targetScene);
      const requiredKeys = getRequiredSpriteKeys(
        targetCondition,
        currentSpec.layers,
        Boolean(currentSpec.flash)
      );

      cancelSpriteRequest?.();
      const spriteReq = requestAmbientSprites({
        condition: targetCondition,
        paperTone: targetScene.paperTone,
        scene: targetScene,
        dpr,
        requiredKeys,
        priority: isScrubActive ? 'background' : 'near',
        isCurrent: () => !disposed && lastAmbientKey === nextAmbientKey,
        onSpriteReady: (updatedBank) => {
          if (disposed || lastAmbientKey !== nextAmbientKey) return;
          spriteBankRef.current = updatedBank;
          if (gov.getState().isStaticOnly) {
            renderFrame(AMBIENT_STATIC_ELAPSED_SEC, false);
          }
        },
      });
      cancelSpriteRequest = spriteReq.cancel;
      spriteBankRef.current = spriteReq.bank;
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

    const syncScrubState = () => {
      const { target, isScrubActive, isScrubbing } = resolveTargetScene();
      const myToken = ++scrubToken;
      cancelPendingScrubBg?.();
      cancelPendingScrubBg = null;

      // Pause ambient extras (force L1) during active scrub drag, restore afterwards
      const baseForced = forcedLevelRef.current;
      const nextForced: AmbientLevel | null = isScrubbing
        ? baseForced !== null
          ? (Math.max(baseForced, 1) as AmbientLevel)
          : 1
        : baseForced;
      gov.setEnvironmentalFlags({ forcedLevel: nextForced });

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
        syncAmbientSpritesForScene(target, false);
        if (gov.getState().isStaticOnly) {
          renderFrame(AMBIENT_STATIC_ELAPSED_SEC, false);
          unsubStaticComplete?.();
          unsubStaticComplete = !layerBundle.complete
            ? onSceneBundleComplete(layerBundle, () =>
                renderFrame(AMBIENT_STATIC_ELAPSED_SEC, false)
              )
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
          syncAmbientSpritesForScene(readyScene, isScrubActive);
          if (gov.getState().isStaticOnly) {
            renderFrame(AMBIENT_STATIC_ELAPSED_SEC, false);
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
        syncAmbientSpritesForScene(target, isScrubActive);
        if (gov.getState().isStaticOnly) {
          renderFrame(AMBIENT_STATIC_ELAPSED_SEC, false);
        }
      } else {
        syncAmbientSpritesForScene(target, isScrubActive);
      }
    };

    syncScrubState();

    const syncPauseFlags = () => {
      const hidden = typeof document !== 'undefined' ? document.hidden : false;
      gov.setEnvironmentalFlags({ paused: hidden || isOffscreen });
    };

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          isOffscreen = !entries.some((entry) => entry.isIntersecting);
          syncPauseFlags();
        },
        { threshold: 0.01 }
      );
      io.observe(canvas);
    }

    const onVisibility = () => {
      syncPauseFlags();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    const unsubScrub = FLAGS.scrubV2
      ? scrubStore.subscribe(() => {
          if (!disposed) {
            syncScrubState();
          }
        })
      : undefined;

    const initialState = gov.getState();
    if (initialState.isStaticOnly) {
      renderFrame(AMBIENT_STATIC_ELAPSED_SEC, false);
      return () => {
        disposed = true;
        unsubScrub?.();
        unsubStaticComplete?.();
        cancelPendingScrubBg?.();
        cancelSpriteRequest?.();
        io?.disconnect();
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibility);
        }
        const active = activeBundleRef.current;
        if (active && !active.bundle.complete) {
          cancelSceneBundleBuild(active.bundle);
        }
      };
    }

    let unsubTicker: (() => void) | null = null;

    const handleTick = (elapsedSec: number) => {
      if (gov.getState().isStaticOnly) {
        renderFrame(AMBIENT_STATIC_ELAPSED_SEC, false);
        unsubTicker?.();
        unsubTicker = null;
        return;
      }
      renderFrame(elapsedSec, true);
    };

    renderFrame(
      typeof document !== 'undefined' && document.hidden
        ? AMBIENT_STATIC_ELAPSED_SEC
        : 0,
      false
    );

    unsubTicker = subscribe(handleTick, {
      maxFps: 30,
      pauseWhenOffscreen: canvas,
    });

    return () => {
      disposed = true;
      unsubTicker?.();
      unsubScrub?.();
      unsubStaticComplete?.();
      cancelPendingScrubBg?.();
      cancelSpriteRequest?.();
      io?.disconnect();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      const active = activeBundleRef.current;
      if (active && !active.bundle.complete) {
        cancelSceneBundleBuild(active.bundle);
      }
    };
  }, [sceneKey, condition, reducedMotion, forcedLevel, width, height]);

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
