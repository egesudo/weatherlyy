import { useEffect, useRef, useState } from 'react';
import { SceneState, TimeOfDayTone } from '../types/weather';
import {
  getOrCreateCachedCanvas,
  getOrCreateSceneLayerBundle,
  paintDetailStaticLayer,
  paintForecastStaticLayerFromScene,
  paintLunarPhaseOrb,
  renderAnimatedSceneFrame,
} from '../watercolor/watercolorEngine';
import {
  DetailSymbolType,
  quantizeSceneCacheKey,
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
}

export function WatercolorHeroIllustration({
  scene,
  conditionLabel,
  width = 148,
  height = 114,
  className = '',
}: HeroIllustrationProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    const layerBundle = getOrCreateSceneLayerBundle(scene, width, height, dpr, 'hero');
    if (!layerBundle) return;

    const drawFrame = (elapsedSec: number) => {
      renderAnimatedSceneFrame(ctx, layerBundle, scene, elapsedSec);
    };

    if (reducedMotion) {
      drawFrame(1.4);
      return;
    }

    let rafId = 0;
    let accumulatedSec = 0;
    let activeStartMs = performance.now();

    const tick = (now: number) => {
      const elapsedSec = accumulatedSec + (now - activeStartMs) / 1000;
      drawFrame(elapsedSec);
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
      drawFrame(1.4);
    } else {
      rafId = window.requestAnimationFrame(tick);
    }

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [scene, reducedMotion, width, height]);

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
}

export function WatercolorForecastCanvas({
  scene,
  size = 46,
  label,
  className = '',
}: ForecastCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const supersample = 3;
    canvas.width = Math.round(size * supersample);
    canvas.height = Math.round(size * supersample);

    const cacheKey = quantizeSceneCacheKey(scene, `forecast3x:${size}`);
    const cached = getOrCreateCachedCanvas(
      cacheKey,
      size,
      size,
      supersample,
      (c, w, h) => paintForecastStaticLayerFromScene(c, w, h, scene, size)
    );

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (cached) {
      ctx.drawImage(cached, 0, 0);
    }
  }, [scene, size]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      style={{ width: size, height: size }}
      className={`shrink-0 select-none ${className}`}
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

export function WatercolorDetailSymbol({
  symbol,
  label,
  size = 28,
  paperTone = 'day',
  className = '',
}: DetailSymbolProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const supersample = 3;
    canvas.width = Math.round(size * supersample);
    canvas.height = Math.round(size * supersample);

    const cached = getOrCreateCachedCanvas(
      `detail3x:${symbol}:${paperTone}:${size}`,
      size,
      size,
      supersample,
      (c, w, h) => paintDetailStaticLayer(c, w, h, symbol, paperTone, size)
    );

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (cached) {
      ctx.drawImage(cached, 0, 0);
    }
  }, [symbol, size, paperTone]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      style={{ width: size, height: size }}
      className={`shrink-0 select-none ${className}`}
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

export function WatercolorLunarCanvas({
  phaseFraction,
  phaseName,
  size = 76,
  paperTone = 'day',
  className = '',
}: LunarCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);

    const quantized = Math.round(phaseFraction * 32);
    const cached = getOrCreateCachedCanvas(
      `lunar:${quantized}:${paperTone}:${size}:${dpr}`,
      size,
      size,
      dpr,
      (c, w, h) => paintLunarPhaseOrb(c, w, h, phaseFraction, paperTone)
    );

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (cached) {
      ctx.drawImage(cached, 0, 0);
    }
  }, [phaseFraction, size, paperTone]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`${phaseName} suluboya ay çizimi`}
      style={{ width: size, height: size }}
      className={`shrink-0 select-none ${className}`}
    />
  );
}
