import { FLAGS } from '../config/flags';
import { SceneState } from '../types/weather';
import { paintQueue } from './paintQueue';
import { recordScrubBundlePaint } from './scrubScene';
import {
  cancelSceneBundleBuild,
  getCachedSceneBundleIfPresent,
  getHeroMaxDpr,
  getOrCreateSceneLayerBundle,
  SceneSpriteBundle,
} from './watercolorEngine';
import { quantizeSceneCacheKey } from './watercolorTypes';

export interface ActiveBundleSnapshot {
  key: string;
  bundle: SceneSpriteBundle;
  scene: SceneState;
}

export interface ResolveScrubBundleParams {
  targetScene: SceneState;
  width: number;
  height: number;
  dpr: number;
  variant: 'hero' | 'horizon';
  currentActive: ActiveBundleSnapshot | null;
  isScrubActive: boolean;
  isScrubbing: boolean;
  isCurrent: () => boolean;
  onBackgroundReady: (bundle: SceneSpriteBundle, key: string, scene: SceneState) => void;
}

export interface ResolveScrubBundleResult {
  key: string;
  bundle: SceneSpriteBundle | null;
  pendingCancel: (() => void) | null;
}

/**
 * Non-blocking bundle lookup for scrubbing:
 * - On cache hit: returns immediately.
 * - On cache miss while scrubbing with an existing frame: retains the last usable bundle
 *   and queues missing Stage-A / bundle painting at 'background' priority.
 */
export function resolveScrubBundle({
  targetScene,
  width,
  height,
  dpr,
  variant,
  currentActive,
  isScrubActive,
  isScrubbing,
  isCurrent,
  onBackgroundReady,
}: ResolveScrubBundleParams): ResolveScrubBundleResult {
  const safeDpr = Math.min(dpr || 1, getHeroMaxDpr());
  const nextKey = quantizeSceneCacheKey(
    targetScene,
    `${variant}:${width}x${height}:dpr${safeDpr}`
  );

  if (currentActive && currentActive.key === nextKey) {
    // If user pinned on a Stage-A-only bundle (when artV2 is off), upgrade asynchronously.
    if (
      !isScrubbing &&
      currentActive.bundle.complete === false &&
      !FLAGS.artV2
    ) {
      const cancelUpgrade = paintQueue.enqueue<SceneSpriteBundle | null>({
        key: `scrub-upgrade:${nextKey}`,
        priority: 'background',
        isCurrent,
        job: () =>
          getOrCreateSceneLayerBundle(targetScene, width, height, dpr, variant, {
            priority: 'background',
            isCurrent,
            stageAOnly: false,
          }),
        onComplete: (ready) => {
          if (!ready || !isCurrent()) return;
          recordScrubBundlePaint();
          onBackgroundReady(ready, nextKey, targetScene);
        },
      });
      return {
        key: nextKey,
        bundle: currentActive.bundle,
        pendingCancel: cancelUpgrade,
      };
    }

    return {
      key: nextKey,
      bundle: currentActive.bundle,
      pendingCancel: null,
    };
  }

  const cached = getCachedSceneBundleIfPresent(
    targetScene,
    width,
    height,
    dpr,
    variant
  );
  if (cached) {
    if (
      !isScrubbing &&
      cached.complete === false &&
      !FLAGS.artV2
    ) {
      const cancelUpgrade = paintQueue.enqueue<SceneSpriteBundle | null>({
        key: `scrub-upgrade:${nextKey}`,
        priority: 'background',
        isCurrent,
        job: () =>
          getOrCreateSceneLayerBundle(targetScene, width, height, dpr, variant, {
            priority: 'background',
            isCurrent,
            stageAOnly: false,
          }),
        onComplete: (ready) => {
          if (!ready || !isCurrent()) return;
          recordScrubBundlePaint();
          onBackgroundReady(ready, nextKey, targetScene);
        },
      });
      return { key: nextKey, bundle: cached, pendingCancel: cancelUpgrade };
    }
    return { key: nextKey, bundle: cached, pendingCancel: null };
  }

  // Never block painting on main thread while scrubbing when a previous bundle is already drawn
  if (
    isScrubActive &&
    currentActive?.bundle.staticBase &&
    currentActive.bundle.staticBase.width > 0
  ) {
    const cancelQueued = paintQueue.enqueue<SceneSpriteBundle | null>({
      key: `scrub-bg:${nextKey}`,
      priority: 'background',
      isCurrent,
      job: () =>
        getOrCreateSceneLayerBundle(targetScene, width, height, dpr, variant, {
          priority: 'background',
          isCurrent,
          stageAOnly: isScrubbing && !FLAGS.artV2,
        }),
      onComplete: (ready) => {
        if (!ready || !isCurrent()) return;
        recordScrubBundlePaint();
        onBackgroundReady(ready, nextKey, targetScene);
      },
    });
    return {
      key: currentActive.key,
      bundle: currentActive.bundle,
      pendingCancel: cancelQueued,
    };
  }

  if (currentActive && !currentActive.bundle.complete) {
    cancelSceneBundleBuild(currentActive.bundle);
  }

  const syncOrStaged = getOrCreateSceneLayerBundle(
    targetScene,
    width,
    height,
    dpr,
    variant,
    isScrubActive
      ? {
          priority: 'background',
          isCurrent,
          stageAOnly: isScrubbing && !FLAGS.artV2,
        }
      : undefined
  );

  if (syncOrStaged && isScrubActive) {
    recordScrubBundlePaint();
  }

  return {
    key: nextKey,
    bundle: syncOrStaged,
    pendingCancel: null,
  };
}
