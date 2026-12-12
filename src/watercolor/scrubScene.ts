import { describeSky } from '../services/weatherLogicEngine';
import { HourlyPoint, SceneState } from '../types/weather';

const SCRUB_QUANTUM_STEPS = 20; // 0.05 h precision
const SCRUB_FRAME_WINDOW = 60;
const APP_RENDER_WINDOW_MS = 1000;

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function quantizeScrubTime(t: number, maxHour = 23): number {
  if (!Number.isFinite(t)) return 0;
  const clamped = Math.max(0, Math.min(Math.max(0, maxHour), t));
  const rounded = Math.round(clamped * SCRUB_QUANTUM_STEPS) / SCRUB_QUANTUM_STEPS;
  return Number(rounded.toFixed(2));
}

export function interpolateScene(
  a: SceneState,
  b: SceneState,
  k: number
): SceneState {
  const t = clamp01(k);
  if (t <= 0) return { ...a };
  if (t >= 1) return { ...b };

  const pickDiscrete = t >= 0.5 ? b : a;
  return {
    cloud: lerp(a.cloud, b.cloud, t),
    precipIntensity: lerp(a.precipIntensity, b.precipIntensity, t),
    sunElevation: lerp(a.sunElevation, b.sunElevation, t),
    wind: lerp(a.wind, b.wind, t),
    moonPhase: lerp(a.moonPhase, b.moonPhase, t),
    moonIlluminationPct: lerp(a.moonIlluminationPct, b.moonIlluminationPct, t),
    precipType: pickDiscrete.precipType,
    isDay: pickDiscrete.isDay,
    weatherCode: pickDiscrete.weatherCode,
    tempTint: pickDiscrete.tempTint,
    paperTone: pickDiscrete.paperTone,
  };
}

export function sampleInterpolatedScene(
  scenesByHour: readonly SceneState[],
  t: number
): SceneState | null {
  if (!scenesByHour || scenesByHour.length === 0) return null;
  const maxHour = scenesByHour.length - 1;
  const qt = quantizeScrubTime(t, maxHour);
  const i0 = Math.floor(qt);
  const i1 = Math.min(maxHour, i0 + 1);
  const frac = qt - i0;
  return interpolateScene(scenesByHour[i0], scenesByHour[i1], frac);
}

export function buildHourlyScenes(
  hourly: readonly HourlyPoint[],
  latitude?: number,
  longitude?: number,
  utcOffsetSeconds?: number
): SceneState[] {
  return hourly.slice(0, 24).map(
    (h) =>
      describeSky({
        weatherCode: h.weatherCode,
        cloudCover: h.cloudCover ?? null,
        isDay: h.isDay,
        precipitation: h.precipitation,
        windSpeed: h.windSpeed,
        temperature: h.temperature,
        apparentTemperature: h.apparentTemperature,
        timeIso: h.timeIso,
        latitude,
        longitude,
        utcOffsetSeconds,
      }).sceneParams
  );
}

// Lightweight imperative telemetry for PerfOverlay & ?debug=scrub (no React state)
const appRenderTimestamps: number[] = [];
let totalAppRenders = 0;
const scrubFrameMsWindow: number[] = [];
let scrubBundlesPainted = 0;

function getPerfNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function incrementAppRender(nowMs = getPerfNow()): void {
  totalAppRenders += 1;
  appRenderTimestamps.push(nowMs);
  const cutoff = nowMs - APP_RENDER_WINDOW_MS;
  while (appRenderTimestamps.length > 0 && appRenderTimestamps[0] < cutoff) {
    appRenderTimestamps.shift();
  }
}

export function recordScrubFrameMs(durationMs: number): void {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  scrubFrameMsWindow.push(durationMs);
  if (scrubFrameMsWindow.length > SCRUB_FRAME_WINDOW) {
    scrubFrameMsWindow.shift();
  }
}

export function recordScrubBundlePaint(): void {
  scrubBundlesPainted += 1;
}

export function resetScrubTelemetry(): void {
  appRenderTimestamps.length = 0;
  totalAppRenders = 0;
  scrubFrameMsWindow.length = 0;
  scrubBundlesPainted = 0;
}

function percentile(samples: readonly number[], pct: number): number {
  if (samples.length === 0) return 0;
  const sorted = samples.slice().sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(pct * sorted.length) - 1)
  );
  return sorted[idx];
}

export interface ScrubPerfStats {
  appRenderCount: number;
  appRendersPerSec: number;
  scrubFrameP50Ms: number;
  scrubFrameP95Ms: number;
  scrubBundlesPainted: number;
}

export function getScrubPerfStats(nowMs = getPerfNow()): ScrubPerfStats {
  const cutoff = nowMs - APP_RENDER_WINDOW_MS;
  while (appRenderTimestamps.length > 0 && appRenderTimestamps[0] < cutoff) {
    appRenderTimestamps.shift();
  }
  return {
    appRenderCount: totalAppRenders,
    appRendersPerSec: appRenderTimestamps.length,
    scrubFrameP50Ms: percentile(scrubFrameMsWindow, 0.5),
    scrubFrameP95Ms: percentile(scrubFrameMsWindow, 0.95),
    scrubBundlesPainted,
  };
}
