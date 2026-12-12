import { FLAGS } from '../config/flags';
import { describeSky } from '../services/weatherLogicEngine';
import { HourlyPoint, SceneState, TimeOfDayTone } from '../types/weather';
import { paintQueue, PaintPriority } from './paintQueue';
import {
  cancelSceneBundleBuild,
  getOrCreateSceneLayerBundle,
  onSceneBundleComplete,
  SceneSpriteBundle,
} from './watercolorEngine';
import { quantizeSceneCacheKey } from './watercolorTypes';

export interface BatteryManagerLike {
  charging?: boolean;
  level?: number;
}

export interface PrewarmEnvironmentLike {
  artV2?: boolean;
  hidden?: boolean;
  connection?: { saveData?: boolean } | null;
  getBattery?: () => Promise<BatteryManagerLike | null | undefined>;
}

export const PREWARM_HORIZON_HOURS = 6;
export const MAX_PREWARM_SCENES = 2;

function getDefaultEnv(): PrewarmEnvironmentLike {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as {
          connection?: { saveData?: boolean };
          getBattery?: () => Promise<BatteryManagerLike>;
        })
      : undefined;
  return {
    artV2: FLAGS.artV2,
    hidden: typeof document !== 'undefined' ? document.hidden : false,
    connection: nav?.connection ?? null,
    getBattery:
      nav && typeof nav.getBattery === 'function'
        ? () => nav.getBattery!()
        : undefined,
  };
}

export function shouldPrewarmSync(env: PrewarmEnvironmentLike = getDefaultEnv()): boolean {
  if (!(env.artV2 ?? FLAGS.artV2)) return false;
  if (env.hidden) return false;
  if (env.connection?.saveData) return false;
  return true;
}

export async function shouldPrewarmForecastScenes(
  env: PrewarmEnvironmentLike = getDefaultEnv()
): Promise<boolean> {
  if (!shouldPrewarmSync(env)) return false;

  if (typeof env.getBattery === 'function') {
    try {
      const battery = await env.getBattery();
      if (
        battery &&
        battery.charging === false &&
        typeof battery.level === 'number' &&
        battery.level < 0.2
      ) {
        return false;
      }
    } catch {
      // Ignore unavailable/rejected Battery Status API
    }
  }

  const isHidden =
    env.hidden !== undefined
      ? env.hidden
      : typeof document !== 'undefined' && document.hidden;
  if (isHidden) {
    return false;
  }

  return true;
}

/**
 * Picks up to `maxScenes` (default 2) distinct upcoming SceneState objects
 * from the next `horizonHours` (default 6h) of hourly forecasts.
 */
export function selectNextForecastScenes(
  hourly: HourlyPoint[] | undefined,
  currentScene: SceneState,
  paperTone: TimeOfDayTone,
  nowMs?: number,
  maxScenes = MAX_PREWARM_SCENES,
  horizonHours = PREWARM_HORIZON_HOURS
): SceneState[] {
  if (!hourly || hourly.length === 0 || maxScenes <= 0) return [];

  const parsedTimes = hourly.map((pt) => {
    const ms = Date.parse(pt.timeIso);
    return Number.isFinite(ms) ? ms : null;
  });

  const referenceMs =
    typeof nowMs === 'number' && Number.isFinite(nowMs)
      ? nowMs
      : parsedTimes[0] ?? Date.now();
  const cutoffMs = referenceMs + horizonHours * 3600_000;

  const seenKeys = new Set<string>([quantizeSceneCacheKey(currentScene)]);
  const selected: SceneState[] = [];

  for (let i = 0; i < hourly.length; i++) {
    const pt = hourly[i];
    const ptMs = parsedTimes[i];

    if (ptMs !== null) {
      if (ptMs <= referenceMs) continue;
      if (ptMs > cutoffMs) break;
    } else {
      if (i === 0 || i > horizonHours) continue;
    }

    const sky = describeSky({
      weatherCode: pt.weatherCode,
      cloudCover: pt.cloudCover ?? null,
      precipitation: pt.precipitation,
      isDay: pt.isDay,
      windSpeed: pt.windSpeed,
      temperature: pt.temperature,
      apparentTemperature: pt.apparentTemperature,
      timeIso: pt.timeIso,
      paperTone,
    });

    const sceneKey = quantizeSceneCacheKey(sky.sceneParams);
    if (seenKeys.has(sceneKey)) continue;

    seenKeys.add(sceneKey);
    selected.push(sky.sceneParams);
    if (selected.length >= maxScenes) break;
  }

  return selected;
}

export interface ForecastPrewarmOptions {
  currentBundle: SceneSpriteBundle;
  currentScene: SceneState;
  hourly: HourlyPoint[] | undefined;
  paperTone: TimeOfDayTone;
  width: number;
  height: number;
  dpr: number;
  variant: 'hero' | 'horizon';
  nowMs?: number;
  env?: PrewarmEnvironmentLike;
  enqueuePrewarmJob?: (
    scene: SceneState,
    index: number,
    isCurrent: () => boolean
  ) => void;
}

/**
 * Waits for currentBundle to finish staging, checks visibility/saveData/battery guards,
 * then queues background prewarming for the next 2 distinct forecast scenes within 6 hours.
 */
export function scheduleForecastPrewarm(options: ForecastPrewarmOptions): () => void {
  const {
    currentBundle,
    currentScene,
    hourly,
    paperTone,
    width,
    height,
    dpr,
    variant,
    nowMs,
    env,
    enqueuePrewarmJob,
  } = options;

  if (!(env?.artV2 ?? FLAGS.artV2)) {
    return () => undefined;
  }
  if (!hourly || hourly.length === 0) {
    return () => undefined;
  }

  let disposed = false;
  const spawnedBundles: SceneSpriteBundle[] = [];
  const queuedCancels: Array<() => void> = [];
  let unsubComplete: (() => void) | null = null;
  let onVisibilityChange: (() => void) | null = null;

  const cancelAll = () => {
    disposed = true;
    unsubComplete?.();
    unsubComplete = null;
    if (onVisibilityChange && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      onVisibilityChange = null;
    }
    for (const cancelQueued of queuedCancels) {
      cancelQueued();
    }
    queuedCancels.length = 0;
    for (const bundle of spawnedBundles) {
      if (!bundle.complete) {
        cancelSceneBundleBuild(bundle);
      }
    }
    spawnedBundles.length = 0;
  };

  if (typeof document !== 'undefined') {
    onVisibilityChange = () => {
      if (document.hidden) {
        cancelAll();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const startPrewarm = async () => {
    if (disposed) return;
    const allowed = await shouldPrewarmForecastScenes(env);
    if (!allowed || disposed) return;

    const upcoming = selectNextForecastScenes(
      hourly,
      currentScene,
      paperTone,
      nowMs
    );
    if (upcoming.length === 0 || disposed) return;

    upcoming.forEach((nextScene, idx) => {
      if (disposed) return;
      const isCurrent = () =>
        !disposed && !(typeof document !== 'undefined' && document.hidden);
      if (enqueuePrewarmJob) {
        enqueuePrewarmJob(nextScene, idx, isCurrent);
        return;
      }
      const prewarmJobKey = quantizeSceneCacheKey(
        nextScene,
        `prewarm:${variant}:${width}x${height}:dpr${dpr}`
      );
      const cancelQueued = paintQueue.enqueue<SceneSpriteBundle | null>({
        key: prewarmJobKey,
        priority: 'background',
        isCurrent,
        job: () =>
          getOrCreateSceneLayerBundle(nextScene, width, height, dpr, variant, {
            priority: 'background' as PaintPriority,
            isPrewarm: true,
            isCurrent,
          }),
        onComplete: (prewarmed) => {
          if (prewarmed) {
            spawnedBundles.push(prewarmed);
          }
        },
      });
      queuedCancels.push(cancelQueued);
    });
  };

  unsubComplete = onSceneBundleComplete(currentBundle, () => {
    if (!disposed) {
      void startPrewarm();
    }
  });

  return cancelAll;
}
