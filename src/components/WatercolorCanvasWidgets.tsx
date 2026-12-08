import { useEffect, useRef, useState } from 'react';
import {
  getOrCreateCachedCanvas,
  paintAnimatedAtmosphereOverlay,
  paintDetailStaticLayer,
  paintForecastStaticLayer,
  paintHeroStaticLayer,
  paintLunarPhaseOrb,
} from '../watercolor/watercolorEngine';
import {
  DetailSymbolType,
  mapWeatherCodeToCondition,
  WatercolorCondition,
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
  weatherCode: number;
  isDay: boolean;
  windSpeed?: number;
  conditionLabel: string;
  width?: number;
  height?: number;
  className?: string;
}

export function WatercolorHeroIllustration({
  weatherCode,
  isDay,
  windSpeed = 0,
  conditionLabel,
  width = 236,
  height = 172,
  className = '',
}: HeroIllustrationProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const condition: WatercolorCondition = mapWeatherCodeToCondition(weatherCode, isDay, windSpeed);
  const windTierSpeed = Math.round(windSpeed / 4) * 4;
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    const staticLayer = getOrCreateCachedCanvas(
      `hero:${condition}:${isDay}:${width}x${height}:${dpr}`,
      width,
      height,
      dpr,
      (c, w, h) => paintHeroStaticLayer(c, w, h, condition, isDay)
    );

    const drawFrame = (elapsedSec: number) => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (staticLayer) {
        ctx.drawImage(staticLayer, 0, 0);
      }
      ctx.scale(dpr, dpr);
      paintAnimatedAtmosphereOverlay(
        ctx,
        width,
        height,
        condition,
        isDay,
        elapsedSec,
        'hero',
        windTierSpeed
      );
      ctx.restore();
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
  }, [condition, isDay, windTierSpeed, reducedMotion, width, height]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`${conditionLabel} suluboya çizimi`}
      style={{ width, height }}
      className={`shrink-0 select-none wash-mask-panoramic ${className}`}
    />
  );
}

interface ForecastCanvasProps {
  weatherCode: number;
  isDay?: boolean;
  windSpeed?: number;
  size?: number;
  label: string;
  className?: string;
}

export function WatercolorForecastCanvas({
  weatherCode,
  isDay = true,
  windSpeed = 0,
  size = 38,
  label,
  className = '',
}: ForecastCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const condition = mapWeatherCodeToCondition(weatherCode, isDay, windSpeed);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);

    const cached = getOrCreateCachedCanvas(
      `forecast:${condition}:${isDay}:${size}:${dpr}`,
      size,
      size,
      dpr,
      (c, w, h) => paintForecastStaticLayer(c, w, h, condition, isDay)
    );

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (cached) {
      ctx.drawImage(cached, 0, 0);
    }
  }, [condition, isDay, size]);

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
  className?: string;
}

export function WatercolorDetailSymbol({
  symbol,
  label,
  size = 28,
  className = '',
}: DetailSymbolProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);

    const cached = getOrCreateCachedCanvas(
      `detail:${symbol}:${size}:${dpr}`,
      size,
      size,
      dpr,
      (c, w, h) => paintDetailStaticLayer(c, w, h, symbol)
    );

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (cached) {
      ctx.drawImage(cached, 0, 0);
    }
  }, [symbol, size]);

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
  className?: string;
}

export function WatercolorLunarCanvas({
  phaseFraction,
  phaseName,
  size = 76,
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
      `lunar:${quantized}:${size}:${dpr}`,
      size,
      size,
      dpr,
      (c, w, h) => paintLunarPhaseOrb(c, w, h, phaseFraction)
    );

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (cached) {
      ctx.drawImage(cached, 0, 0);
    }
  }, [phaseFraction, size]);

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
