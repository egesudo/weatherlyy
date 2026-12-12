import { SceneState } from '../../types/weather';
import { WatercolorCondition } from '../watercolorTypes';

export const AMBIENT_LOOP_PERIOD_SEC = 24;
export const AMBIENT_STATIC_ELAPSED_SEC = 1.4;

export type AmbientLevel = 0 | 1 | 2 | 3;

export type AmbientLayerKind =
  | 'birds'
  | 'cloudShadow'
  | 'shootingStar'
  | 'parallaxClouds'
  | 'mistTrees'
  | 'ripples'
  | 'drips'
  | 'snowFar'
  | 'snowNear'
  | 'stormPulse'
  | 'bigSway'
  | 'sunDrift';

export interface AmbientLayerSpec {
  kind: AmbientLayerKind;
  count: number;
  cyclesPerLoop: number;
  fps: number;
  z: number;
  minLevel: AmbientLevel;
  slantRad?: number;
  variant?: 'default' | 'slantedRain' | 'far' | 'near';
}

export interface AmbientFlashSpec {
  maxAlpha: number;
  maxAreaFrac: number;
  minGapSec: number;
}

export interface AmbientSpec {
  condition: WatercolorCondition;
  isDay: boolean;
  layers: AmbientLayerSpec[];
  flash: AmbientFlashSpec | null;
}

export interface StormFlashEvaluation {
  active: boolean;
  alpha: number;
  areaFrac: number;
}

export function computeWindRainSlantRad(windSpeedKmh: number): number {
  const safeWind = Number.isFinite(windSpeedKmh) ? Math.max(0, windSpeedKmh) : 0;
  // Gentle 0.10 rad drizzle/still slant up to ~0.46 rad (~26 deg) in gale winds
  return Math.min(0.46, 0.1 + safeWind * 0.0085);
}

/**
 * Pure declarative specification of procedural watercolor ambient overlays
 * for any weather condition and day/night posture.
 * Every cycle count is an exact positive integer so frame(u=0) === frame(u=1).
 */
export function getAmbientSpec(
  condition: WatercolorCondition,
  isDay: boolean,
  scene: SceneState
): AmbientSpec {
  const windSpeed = Number.isFinite(scene.wind) ? Math.max(0, scene.wind) : 0;
  const slantRad = computeWindRainSlantRad(windSpeed);

  switch (condition) {
    case 'clear': {
      if (!isDay) {
        return {
          condition,
          isDay,
          layers: [
            {
              kind: 'shootingStar',
              count: 1,
              cyclesPerLoop: 1,
              fps: 30,
              z: 2,
              minLevel: 0,
            },
          ],
          flash: null,
        };
      }
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'cloudShadow',
            count: 2,
            cyclesPerLoop: 1,
            fps: 24,
            z: 1,
            minLevel: 0,
          },
          {
            kind: 'birds',
            count: 3,
            cyclesPerLoop: 1,
            fps: 8,
            z: 4,
            minLevel: 1,
          },
        ],
        flash: null,
      };
    }

    case 'mainlyClear':
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'parallaxClouds',
            count: 2,
            cyclesPerLoop: 1,
            fps: 24,
            z: 2,
            minLevel: 0,
            variant: 'near',
          },
        ],
        flash: null,
      };

    case 'partlyCloudy':
    case 'cloudy':
    case 'overcast': {
      const farCount = condition === 'partlyCloudy' ? 2 : 3;
      const nearCount = condition === 'overcast' ? 4 : 3;
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'parallaxClouds',
            count: farCount,
            cyclesPerLoop: 1,
            fps: 24,
            z: 1,
            minLevel: 1,
            variant: 'far',
          },
          {
            kind: 'parallaxClouds',
            count: nearCount,
            cyclesPerLoop: 2,
            fps: 24,
            z: 3,
            minLevel: 0,
            variant: 'near',
          },
        ],
        flash: null,
      };
    }

    case 'fog':
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'mistTrees',
            count: 3,
            cyclesPerLoop: 1,
            fps: 24,
            z: 2,
            minLevel: 0,
            variant: 'near',
          },
          {
            kind: 'mistTrees',
            count: 2,
            cyclesPerLoop: 2,
            fps: 24,
            z: 4,
            minLevel: 1,
            variant: 'far',
          },
        ],
        flash: null,
      };

    case 'drizzle':
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'ripples',
            count: 2,
            cyclesPerLoop: 6,
            fps: 8,
            z: 2,
            minLevel: 0,
          },
          {
            kind: 'drips',
            count: 3,
            cyclesPerLoop: 6,
            fps: 24,
            z: 4,
            minLevel: 1,
            variant: 'default',
          },
        ],
        flash: null,
      };

    case 'lightRain':
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'ripples',
            count: 3,
            cyclesPerLoop: 8,
            fps: 8,
            z: 2,
            minLevel: 0,
          },
          {
            kind: 'drips',
            count: 5,
            cyclesPerLoop: 8,
            fps: 24,
            z: 4,
            minLevel: 1,
            variant: 'default',
          },
        ],
        flash: null,
      };

    case 'heavyRain':
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'ripples',
            count: 6,
            cyclesPerLoop: 10,
            fps: 8,
            z: 2,
            minLevel: 0,
          },
          {
            kind: 'drips',
            count: 14,
            cyclesPerLoop: 16,
            fps: 30,
            z: 5,
            minLevel: 0,
            slantRad,
            variant: 'slantedRain',
          },
          {
            kind: 'drips',
            count: 4,
            cyclesPerLoop: 8,
            fps: 24,
            z: 4,
            minLevel: 1,
            variant: 'default',
          },
        ],
        flash: null,
      };

    case 'snow':
    case 'snowShowers': {
      const showers = condition === 'snowShowers';
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'snowFar',
            count: showers ? 14 : 10,
            cyclesPerLoop: showers ? 3 : 2,
            fps: 24,
            z: 2,
            minLevel: 1,
          },
          {
            kind: 'snowNear',
            count: showers ? 12 : 8,
            cyclesPerLoop: showers ? 4 : 3,
            fps: 30,
            z: 5,
            minLevel: 0,
          },
        ],
        flash: null,
      };
    }

    case 'thunderstorms':
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'stormPulse',
            count: 2,
            cyclesPerLoop: 3,
            fps: 24,
            z: 3,
            minLevel: 0,
          },
          {
            kind: 'ripples',
            count: 5,
            cyclesPerLoop: 8,
            fps: 8,
            z: 2,
            minLevel: 1,
          },
        ],
        flash: {
          maxAlpha: 0.3,
          maxAreaFrac: 0.22,
          minGapSec: 4,
        },
      };

    case 'windy':
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'bigSway',
            count: 4,
            cyclesPerLoop: 4,
            fps: 8,
            z: 4,
            minLevel: 0,
            slantRad,
          },
          {
            kind: 'bigSway',
            count: 2,
            cyclesPerLoop: 6,
            fps: 8,
            z: 5,
            minLevel: 1,
            slantRad,
          },
        ],
        flash: null,
      };

    case 'sunrise':
    case 'sunset':
      return {
        condition,
        isDay,
        layers: [
          {
            kind: 'sunDrift',
            count: 2,
            cyclesPerLoop: 1,
            fps: 24,
            z: 1,
            minLevel: 0,
          },
          {
            kind: 'cloudShadow',
            count: 1,
            cyclesPerLoop: 1,
            fps: 24,
            z: 2,
            minLevel: 1,
          },
        ],
        flash: null,
      };
  }
}

export function filterActiveLayersForLevel(
  spec: AmbientSpec,
  level: AmbientLevel
): AmbientLayerSpec[] {
  return spec.layers
    .filter((layer) => (level === 0 ? true : layer.minLevel === 0))
    .slice()
    .sort((a, b) => a.z - b.z);
}

// Two gentle regional cloud-flash envelopes per 24s loop (at 4.5s and 16.5s), >= 12s apart, 480ms soft ease
const FLASH_CENTER_TIMES_SEC = [4.5, 16.5] as const;
const FLASH_HALF_WINDOW_SEC = 0.24; // 240 ms ease-in + 240 ms ease-out (>= 150 ms)

/**
 * Photosensitivity-safe lightning flash evaluator:
 * - Strictly disabled at L1+ and under reduced motion
 * - Peak alpha capped at <= flash.maxAlpha (<= 0.35)
 * - Area capped at <= flash.maxAreaFrac (<= 0.25)
 * - Smooth raised-cosine ease in/out >= 150ms, exact 0 at t=0 and t=LOOP_PERIOD_SEC
 */
export function evaluateStormFlash(
  flash: AmbientFlashSpec | null,
  elapsedSec: number,
  level: AmbientLevel,
  reducedMotion: boolean,
  loopPeriodSec = AMBIENT_LOOP_PERIOD_SEC
): StormFlashEvaluation {
  if (!flash || level >= 1 || reducedMotion) {
    return { active: false, alpha: 0, areaFrac: 0 };
  }

  const maxAlpha = Math.min(0.35, Math.max(0, flash.maxAlpha));
  const maxAreaFrac = Math.min(0.25, Math.max(0, flash.maxAreaFrac));
  const period = Math.max(1, loopPeriodSec);
  const tMod = ((elapsedSec % period) + period) % period;

  for (const centerSec of FLASH_CENTER_TIMES_SEC) {
    const dist = Math.abs(tMod - centerSec);
    if (dist < FLASH_HALF_WINDOW_SEC) {
      const normalized = dist / FLASH_HALF_WINDOW_SEC; // 0 at peak, 1 at edges
      const ease = 0.5 * (1 + Math.cos(normalized * Math.PI));
      return {
        active: ease > 0.001,
        alpha: ease * maxAlpha,
        areaFrac: maxAreaFrac,
      };
    }
  }

  return { active: false, alpha: 0, areaFrac: 0 };
}
