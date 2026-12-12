import { memo, MutableRefObject, useEffect, useRef } from 'react';
import { FLAGS } from '../config/flags';
import { scrubStore } from '../state/scrubStore';
import { resolveThemeMetaColor } from '../services/paperThemeService';
import {
  clearSkyThemeVars,
  SkyThemeController,
} from '../services/skyThemeService';
import { PaperThemeId, SceneState, TimeOfDayTone } from '../types/weather';
import { getScrubPerfStats, sampleInterpolatedScene } from '../watercolor/scrubScene';
import { subscribe } from '../watercolor/ticker';
import { mapSceneToCondition, WatercolorCondition } from '../watercolor/watercolorTypes';

interface ScrubThemeAndDebugDriverProps {
  scenesByHour: readonly SceneState[];
  liveScene: SceneState;
  liveCondition: WatercolorCondition;
  paperTheme: PaperThemeId;
  surfaceTone: TimeOfDayTone;
  skyThemeControllerRef: MutableRefObject<SkyThemeController | null>;
  hasInlineSkyVarsRef: MutableRefObject<boolean>;
  disabled: boolean;
}

const DEFERRED_WINDOW_VARS = new Set(['--window-tint', '--window-tint-rgb']);
const DEBUG_SWEEP_PERIOD_SEC = 10;

export const ScrubThemeAndDebugDriver = memo(function ScrubThemeAndDebugDriver({
  scenesByHour,
  liveScene,
  liveCondition,
  paperTheme,
  surfaceTone,
  skyThemeControllerRef,
  hasInlineSkyVarsRef,
  disabled,
}: ScrubThemeAndDebugDriverProps) {
  const scenesByHourRef = useRef(scenesByHour);
  scenesByHourRef.current = scenesByHour;
  const liveSceneRef = useRef(liveScene);
  liveSceneRef.current = liveScene;
  const liveConditionRef = useRef(liveCondition);
  liveConditionRef.current = liveCondition;
  const paperThemeRef = useRef(paperTheme);
  paperThemeRef.current = paperTheme;
  const surfaceToneRef = useRef(surfaceTone);
  surfaceToneRef.current = surfaceTone;

  const hasDeferredWindowTintRef = useRef(false);

  // Theme preview updates during scrub (bypass 60s rate limit; defer --window-tint & <meta theme-color> until pin/idle)
  useEffect(() => {
    if (!FLAGS.scrubV2 || disabled) return;

    let pendingRafId = 0;
    let pendingFlushFull = false;

    const flushTheme = () => {
      pendingRafId = 0;
      const root = document.documentElement;
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      const controller = skyThemeControllerRef.current;
      if (!controller) return;

      const currentPaperTheme = paperThemeRef.current;
      const currentSurfaceTone = surfaceToneRef.current;

      if (!FLAGS.themeV2 || currentPaperTheme !== 'auto') {
        if (hasInlineSkyVarsRef.current) {
          clearSkyThemeVars(root);
          hasInlineSkyVarsRef.current = false;
        }
        root.dataset.paperTheme = currentPaperTheme;
        root.dataset.paperTone = currentSurfaceTone;
        if (metaTheme) {
          metaTheme.setAttribute(
            'content',
            resolveThemeMetaColor(currentPaperTheme, currentSurfaceTone)
          );
        }
        hasDeferredWindowTintRef.current = false;
        return;
      }

      const snap = scrubStore.getSnapshot();
      const isScrubbing = snap.mode === 'scrubbing';
      const isPreviewActive = snap.mode !== 'idle' && snap.t !== null;
      const interpolated =
        isPreviewActive && scenesByHourRef.current.length > 0
          ? sampleInterpolatedScene(scenesByHourRef.current, snap.t!)
          : null;

      const targetScene = interpolated ?? liveSceneRef.current;
      const targetCond = interpolated
        ? mapSceneToCondition(interpolated)
        : liveConditionRef.current;

      const nextTheme = controller.update(targetScene, targetCond, {
        mode: 'preview',
      });
      const resolved =
        nextTheme ??
        (!isScrubbing && hasDeferredWindowTintRef.current
          ? controller.getCurrent()
          : null);

      if (!resolved) {
        if (!isScrubbing && pendingFlushFull) {
          hasDeferredWindowTintRef.current = false;
        }
        return;
      }

      root.dataset.paperTheme = currentPaperTheme;
      root.dataset.paperTone = currentSurfaceTone;

      for (const [prop, value] of Object.entries(resolved.vars)) {
        if (isScrubbing && DEFERRED_WINDOW_VARS.has(prop)) {
          continue;
        }
        root.style.setProperty(prop, value);
      }
      hasInlineSkyVarsRef.current = true;

      if (isScrubbing) {
        hasDeferredWindowTintRef.current = true;
      } else {
        hasDeferredWindowTintRef.current = false;
        if (metaTheme) {
          metaTheme.setAttribute('content', resolved.vars['--paper-ivory']);
        }
      }
      pendingFlushFull = false;
    };

    const scheduleFlush = (flushFull: boolean) => {
      if (flushFull) {
        pendingFlushFull = true;
      }
      if (pendingRafId !== 0) return;
      if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        flushTheme();
        return;
      }
      pendingRafId = window.requestAnimationFrame(flushTheme);
    };

    const unsubscribe = scrubStore.subscribe(() => {
      const snap = scrubStore.getSnapshot();
      scheduleFlush(snap.mode !== 'scrubbing');
    });

    return () => {
      unsubscribe();
      if (pendingRafId !== 0 && typeof window !== 'undefined') {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = 0;
      }
    };
  }, [disabled, skyThemeControllerRef, hasInlineSkyVarsRef]);

  // ?debug=scrub: automated 0 -> 23 -> 0 sweep over 10s using shared ticker (no haptics)
  useEffect(() => {
    if (disabled || typeof window === 'undefined') return;
    const isDebugScrub =
      new URLSearchParams(window.location.search).get('debug') === 'scrub';
    if (!isDebugScrub || scenesByHour.length <= 1) return;

    const maxHour = Math.min(23, scenesByHour.length - 1);
    let lastTickSec: number | null = null;
    let lastLogSec = 0;
    let accumSec = 0;

    const onTick = (elapsedSec: number) => {
      const dtSec = lastTickSec !== null ? Math.max(0, elapsedSec - lastTickSec) : 0;
      lastTickSec = elapsedSec;
      accumSec += dtSec;

      const phase = (accumSec % DEBUG_SWEEP_PERIOD_SEC) / DEBUG_SWEEP_PERIOD_SEC;
      const triangle = phase <= 0.5 ? phase * 2 : (1 - phase) * 2;
      const t = triangle * maxHour;

      scrubStore.setScrub(t);

      if (accumSec - lastLogSec >= 2) {
        lastLogSec = accumSec;
        const stats = getScrubPerfStats();
        console.info(
          `[debug=scrub] t=${t.toFixed(2)}h · p50=${stats.scrubFrameP50Ms.toFixed(
            2
          )}ms · p95=${stats.scrubFrameP95Ms.toFixed(
            2
          )}ms · appRenders/s=${stats.appRendersPerSec} · bundles=${stats.scrubBundlesPainted}`
        );
      }
    };

    const unsub = subscribe(onTick, { maxFps: 30 });
    return () => {
      unsub();
      scrubStore.clear();
    };
  }, [disabled, scenesByHour.length]);

  return null;
});
