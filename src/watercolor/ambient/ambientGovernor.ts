import { AmbientLevel } from './ambientSpec';

export const AMBIENT_P95_DOWNGRADE_MS = 22;
export const AMBIENT_DOWNGRADE_SUSTAIN_MS = 2000;
export const AMBIENT_UPGRADE_STABLE_MS = 30000;
export const AMBIENT_TRANSITION_COOLDOWN_MS = 10000;
export const AMBIENT_SESSION_STORAGE_KEY = 'alder_sky_ambient_level_v1';

export interface AmbientStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export interface AmbientGovernorOptions {
  now?: () => number;
  storage?: AmbientStorageLike | null;
  reducedMotion?: boolean;
  saveData?: boolean;
  paused?: boolean;
  forcedLevel?: AmbientLevel | null;
  sampleWindowSize?: number;
}

export interface AmbientEnvironmentFlags {
  reducedMotion?: boolean;
  saveData?: boolean;
  paused?: boolean;
  forcedLevel?: AmbientLevel | null;
}

export interface AmbientGovernorState {
  learnedLevel: AmbientLevel;
  effectiveLevel: AmbientLevel;
  paused: boolean;
  forcedByReducedMotion: boolean;
  forcedBySaveData: boolean;
  forcedByDebug: boolean;
  p95FrameMs: number;
  lastFrameMs: number;
  maxFps: 30 | 15 | 0;
  isStaticOnly: boolean;
}

function getDefaultStorage(): AmbientStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function detectConnectionSaveData(): boolean {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const conn = (nav as { connection?: { saveData?: boolean } } | undefined)?.connection;
    return Boolean(conn?.saveData);
  } catch {
    return false;
  }
}

export function computeP95(samples: number[]): number {
  if (samples.length === 0) return 0;
  const sorted = samples.slice().sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[idx];
}

function parseStoredLevel(raw: string | null): AmbientLevel | null {
  if (raw === '0') return 0;
  if (raw === '1') return 1;
  if (raw === '2') return 2;
  if (raw === '3') return 3;
  return null;
}

function clampLevel(val: number): AmbientLevel {
  if (val <= 0) return 0;
  if (val >= 3) return 3;
  return Math.round(val) as AmbientLevel;
}

export function getMaxFpsForLevel(level: AmbientLevel): 30 | 15 | 0 {
  if (level >= 3) return 0;
  if (level === 2) return 15;
  return 30;
}

/**
 * Adaptive L0..L3 performance governor with hysteresis, 10s anti-thrash cooldown,
 * sessionStorage persistence, forced L3 for reducedMotion/saveData, and pause separation.
 */
export function createAmbientGovernor(options: AmbientGovernorOptions = {}) {
  const now =
    options.now ??
    (() =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now());

  const storage =
    options.storage === undefined ? getDefaultStorage() : options.storage;
  const sampleWindowSize = Math.max(8, options.sampleWindowSize ?? 45);

  let learnedLevel: AmbientLevel = parseStoredLevel(
    storage?.getItem(AMBIENT_SESSION_STORAGE_KEY) ?? null
  ) ?? 0;

  let reducedMotion = Boolean(options.reducedMotion);
  let saveData =
    options.saveData === undefined ? detectConnectionSaveData() : Boolean(options.saveData);
  let paused = Boolean(options.paused);
  let forcedLevel: AmbientLevel | null = options.forcedLevel ?? null;

  const samples: number[] = [];
  let lastFrameMs = 0;
  let overBudgetSinceMs: number | null = null;
  let stableSinceMs: number | null = null;
  let lastTransitionMs = -Infinity;

  function persistLevel(level: AmbientLevel): void {
    try {
      storage?.setItem(AMBIENT_SESSION_STORAGE_KEY, String(level));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  function getEffectiveLevel(): AmbientLevel {
    if (forcedLevel !== null) return forcedLevel;
    if (reducedMotion || saveData) return 3;
    return learnedLevel;
  }

  function resetWindows(): void {
    overBudgetSinceMs = null;
    stableSinceMs = null;
  }

  function setEnvironmentalFlags(flags: AmbientEnvironmentFlags): void {
    if (flags.reducedMotion !== undefined) {
      reducedMotion = Boolean(flags.reducedMotion);
    }
    if (flags.saveData !== undefined) {
      saveData = Boolean(flags.saveData);
    }
    if (flags.forcedLevel !== undefined) {
      forcedLevel = flags.forcedLevel;
    }
    if (flags.paused !== undefined) {
      const nextPaused = Boolean(flags.paused);
      if (nextPaused !== paused) {
        paused = nextPaused;
        // Pausing must NOT mutate or downgrade the level, nor bridge downgrade/upgrade windows across hidden gaps
        resetWindows();
      }
    }
  }

  function recordFrame(frameDurationMs: number, timestampMs = now()): AmbientLevel {
    const safeDuration = Number.isFinite(frameDurationMs)
      ? Math.max(0, frameDurationMs)
      : 0;
    lastFrameMs = safeDuration;

    if (paused || forcedLevel !== null || reducedMotion || saveData) {
      return getEffectiveLevel();
    }

    samples.push(safeDuration);
    if (samples.length > sampleWindowSize) {
      samples.shift();
    }

    const p95 = computeP95(samples);
    const inCooldown = timestampMs - lastTransitionMs < AMBIENT_TRANSITION_COOLDOWN_MS;

    if (p95 > AMBIENT_P95_DOWNGRADE_MS) {
      stableSinceMs = null;
      if (overBudgetSinceMs === null) {
        overBudgetSinceMs = timestampMs;
      } else if (
        !inCooldown &&
        learnedLevel < 3 &&
        timestampMs - overBudgetSinceMs >= AMBIENT_DOWNGRADE_SUSTAIN_MS
      ) {
        learnedLevel = clampLevel(learnedLevel + 1);
        lastTransitionMs = timestampMs;
        persistLevel(learnedLevel);
        samples.length = 0;
        resetWindows();
      }
    } else {
      overBudgetSinceMs = null;
      if (stableSinceMs === null) {
        stableSinceMs = timestampMs;
      } else if (
        !inCooldown &&
        learnedLevel > 0 &&
        timestampMs - stableSinceMs >= AMBIENT_UPGRADE_STABLE_MS
      ) {
        learnedLevel = clampLevel(learnedLevel - 1);
        lastTransitionMs = timestampMs;
        persistLevel(learnedLevel);
        samples.length = 0;
        resetWindows();
      }
    }

    return getEffectiveLevel();
  }

  function getState(): AmbientGovernorState {
    const effectiveLevel = getEffectiveLevel();
    return {
      learnedLevel,
      effectiveLevel,
      paused,
      forcedByReducedMotion: reducedMotion,
      forcedBySaveData: saveData,
      forcedByDebug: forcedLevel !== null,
      p95FrameMs: computeP95(samples),
      lastFrameMs,
      maxFps: getMaxFpsForLevel(effectiveLevel),
      isStaticOnly: effectiveLevel >= 3,
    };
  }

  return {
    recordFrame,
    setEnvironmentalFlags,
    getState,
  };
}
