import { useEffect, useRef } from 'react';
import {
  getOrCreateCachedCanvas,
  paintAnimatedAtmosphereOverlay,
  paintHorizonPanoramaBase,
} from '../watercolor/watercolorEngine';
import { mapWeatherCodeToCondition } from '../watercolor/watercolorTypes';
import { usePrefersReducedMotion } from './WatercolorCanvasWidgets';

interface WatercolorSkyStageProps {
  weatherCode: number;
  isDay: boolean;
  windSpeed?: number;
}

export function WatercolorSkyStage({
  weatherCode,
  isDay,
  windSpeed = 0,
}: WatercolorSkyStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const condition = mapWeatherCodeToCondition(weatherCode, isDay, windSpeed);
  const windTierSpeed = Math.round(windSpeed / 4) * 4;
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

    const staticHorizon = getOrCreateCachedCanvas(
      `horizon:${condition}:${isDay}:${dpr}`,
      logicalW,
      logicalH,
      dpr,
      (c, w, h) => paintHorizonPanoramaBase(c, w, h, condition, isDay)
    );

    const drawFrame = (elapsedSec: number) => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (staticHorizon) {
        ctx.drawImage(staticHorizon, 0, 0);
      }
      ctx.scale(dpr, dpr);
      paintAnimatedAtmosphereOverlay(
        ctx,
        logicalW,
        logicalH,
        condition,
        isDay,
        elapsedSec,
        'horizon',
        windTierSpeed
      );
      ctx.restore();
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
  }, [condition, isDay, windTierSpeed, reducedMotion]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative w-full overflow-hidden select-none"
    >
      <div className="relative mx-auto max-w-5xl px-4 sm:px-8">
        <div className="relative h-[128px] md:h-[210px] lg:h-[245px] w-full">
          <canvas
            ref={canvasRef}
            className="h-full w-full object-cover wash-mask-panoramic opacity-95"
          />
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14"
            style={{
              background:
                'linear-gradient(to bottom, rgba(251, 248, 241, 0) 0%, rgba(251, 248, 241, 0.85) 75%, rgba(251, 248, 241, 1) 100%)',
            }}
          />
        </div>
      </div>
    </div>
  );
}
