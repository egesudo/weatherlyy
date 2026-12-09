import { useEffect, useRef } from 'react';
import { SceneState } from '../types/weather';
import {
  getOrCreateSceneLayerBundle,
  renderAnimatedSceneFrame,
} from '../watercolor/watercolorEngine';
import { usePrefersReducedMotion } from './WatercolorCanvasWidgets';

interface WatercolorSkyStageProps {
  scene: SceneState;
}

export function WatercolorSkyStage({ scene }: WatercolorSkyStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const logicalW = 1024;
    const logicalH = 260;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(logicalW * dpr);
    canvas.height = Math.round(logicalH * dpr);

    const layerBundle = getOrCreateSceneLayerBundle(
      scene,
      logicalW,
      logicalH,
      dpr,
      'horizon'
    );
    if (!layerBundle) return;

    const drawFrame = (elapsedSec: number) => {
      renderAnimatedSceneFrame(ctx, layerBundle, scene, elapsedSec);
    };

    if (reducedMotion) {
      drawFrame(2.0);
      return;
    }

    let rafId = 0;
    let accumulatedSec = 0;
    let activeStartMs = performance.now();

    const tick = (now: number) => {
      drawFrame(accumulatedSec + (now - activeStartMs) / 1000);
      rafId = window.requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      if (document.hidden) {
        if (rafId) {
          accumulatedSec += (performance.now() - activeStartMs) / 1000;
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        activeStartMs = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    if (document.hidden) {
      drawFrame(2.0);
    } else {
      rafId = window.requestAnimationFrame(tick);
    }

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [scene, reducedMotion]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative w-full overflow-hidden select-none"
    >
      <div className="relative mx-auto max-w-5xl px-4 sm:px-8">
        <div className="relative h-[136px] md:h-[210px] lg:h-[245px] w-full">
          <canvas
            ref={canvasRef}
            className="h-full w-full object-contain sm:object-cover opacity-95"
          />
        </div>
      </div>
    </div>
  );
}
