import { safeRun } from '../utils/safeRun';

export type TickerCallback = (elapsedSec: number) => void;

export interface SubscribeOptions {
  maxFps?: number;
  initialElapsedSec?: number;
  pauseWhenOffscreen?: Element | null;
}

export interface TickerStats {
  rafLoops: number;
  activeSubscribers: number;
  totalSubscribers: number;
  avgFrameTimeMs: number;
  fps: number;
}

export interface TickerRuntime {
  now: () => number;
  requestAnimationFrame: (cb: FrameRequestCallback) => number;
  cancelAnimationFrame: (id: number) => void;
  isHidden: () => boolean;
}

interface SubscriberEntry {
  fn: TickerCallback;
  maxFps: number;
  minIntervalMs: number;
  accumulatedMs: number;
  activeStartMs: number;
  lastEmitMs: number;
  paused: boolean;
  stopObserver: (() => void) | null;
}

const LOOP_PERIOD_MS = 24000;
const FRAME_SAMPLE_WINDOW = 60;
const MAX_CONTINUOUS_FRAME_GAP_MS = 500;

function wrapPeriodMs(ms: number): number {
  return ((ms % LOOP_PERIOD_MS) + LOOP_PERIOD_MS) % LOOP_PERIOD_MS;
}

function createDefaultRuntime(): TickerRuntime {
  return {
    now: () =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now(),
    requestAnimationFrame: (cb) => window.requestAnimationFrame(cb),
    cancelAnimationFrame: (id) => window.cancelAnimationFrame(id),
    isHidden: () => (typeof document !== 'undefined' ? document.hidden : false),
  };
}

export function createTicker(runtimeOverride?: Partial<TickerRuntime>) {
  const defaultRuntime = createDefaultRuntime();
  const runtime: TickerRuntime = {
    now: runtimeOverride?.now ?? defaultRuntime.now,
    requestAnimationFrame:
      runtimeOverride?.requestAnimationFrame ?? defaultRuntime.requestAnimationFrame,
    cancelAnimationFrame:
      runtimeOverride?.cancelAnimationFrame ?? defaultRuntime.cancelAnimationFrame,
    isHidden: runtimeOverride?.isHidden ?? defaultRuntime.isHidden,
  };

  const subscribers = new Map<TickerCallback, SubscriberEntry>();
  const frameDeltasMs: number[] = [];
  let rafId = 0;
  let lastRafNowMs: number | null = null;
  let visibilityAttached = false;

  const hasActiveSubscribers = (): boolean => {
    for (const sub of subscribers.values()) {
      if (!sub.paused) return true;
    }
    return false;
  };

  const countActiveSubscribers = (): number => {
    let count = 0;
    for (const sub of subscribers.values()) {
      if (!sub.paused && !runtime.isHidden()) count += 1;
    }
    return count;
  };

  const stopLoop = () => {
    if (rafId !== 0) {
      runtime.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastRafNowMs = null;
  };

  const handleVisibilityChange = () => {
    const now = runtime.now();
    if (runtime.isHidden()) {
      for (const sub of subscribers.values()) {
        if (!sub.paused) {
          sub.accumulatedMs = wrapPeriodMs(
            sub.accumulatedMs + Math.max(0, now - sub.activeStartMs)
          );
          sub.activeStartMs = now;
        }
      }
      stopLoop();
    } else {
      for (const sub of subscribers.values()) {
        if (!sub.paused) {
          sub.activeStartMs = now;
          sub.lastEmitMs = -Infinity;
        }
      }
      ensureLoopRunning();
    }
  };

  const attachVisibilityListener = () => {
    if (visibilityAttached || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', handleVisibilityChange);
    visibilityAttached = true;
  };

  const detachVisibilityListener = () => {
    if (!visibilityAttached || typeof document === 'undefined') return;
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    visibilityAttached = false;
  };

  const step = (rafTimestamp: number) => {
    rafId = 0;
    if (runtime.isHidden() || !hasActiveSubscribers()) {
      lastRafNowMs = null;
      return;
    }

    const now = Number.isFinite(rafTimestamp) ? rafTimestamp : runtime.now();
    if (lastRafNowMs !== null) {
      const dt = now - lastRafNowMs;
      if (dt > 0 && dt <= MAX_CONTINUOUS_FRAME_GAP_MS) {
        frameDeltasMs.push(dt);
        if (frameDeltasMs.length > FRAME_SAMPLE_WINDOW) {
          frameDeltasMs.shift();
        }
      }
    }
    lastRafNowMs = now;

    // Iterate over snapshot in case a callback mutates subscriptions
    const activeEntries = Array.from(subscribers.values());
    for (const sub of activeEntries) {
      if (sub.paused || !subscribers.has(sub.fn)) continue;
      if (sub.minIntervalMs <= 0 || now - sub.lastEmitMs >= sub.minIntervalMs - 0.5) {
        sub.lastEmitMs = now;
        const elapsedMs = sub.accumulatedMs + Math.max(0, now - sub.activeStartMs);
        safeRun(() => sub.fn(elapsedMs / 1000));
      }
    }

    if (!runtime.isHidden() && hasActiveSubscribers() && rafId === 0) {
      rafId = runtime.requestAnimationFrame(step);
    } else if (!hasActiveSubscribers()) {
      lastRafNowMs = null;
    }
  };

  const ensureLoopRunning = () => {
    if (typeof window === 'undefined' && !runtimeOverride?.requestAnimationFrame) {
      return;
    }
    if (rafId !== 0 || runtime.isHidden() || !hasActiveSubscribers()) {
      return;
    }
    rafId = runtime.requestAnimationFrame(step);
  };

  const setSubscriberPaused = (fn: TickerCallback, paused: boolean): void => {
    const sub = subscribers.get(fn);
    if (!sub || sub.paused === paused) return;

    const now = runtime.now();
    if (paused) {
      if (!runtime.isHidden()) {
        sub.accumulatedMs = wrapPeriodMs(
          sub.accumulatedMs + Math.max(0, now - sub.activeStartMs)
        );
      }
      sub.activeStartMs = now;
      sub.paused = true;
      if (!hasActiveSubscribers()) {
        stopLoop();
      }
    } else {
      sub.paused = false;
      sub.activeStartMs = now;
      sub.lastEmitMs = -Infinity;
      ensureLoopRunning();
    }
  };

  const observeOffscreenPause = (
    element: Element | null,
    fn: TickerCallback
  ): (() => void) => {
    if (!element || typeof IntersectionObserver === 'undefined') {
      return () => {};
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const isVisible = entries.some((entry) => entry.isIntersecting);
        setSubscriberPaused(fn, !isVisible);
      },
      { threshold: 0.01 }
    );
    observer.observe(element);
    return () => observer.disconnect();
  };

  const unsubscribe = (fn: TickerCallback): void => {
    const sub = subscribers.get(fn);
    if (!sub) return;
    sub.stopObserver?.();
    subscribers.delete(fn);
    if (!hasActiveSubscribers()) {
      stopLoop();
    }
    if (subscribers.size === 0) {
      detachVisibilityListener();
      frameDeltasMs.length = 0;
    }
  };

  const subscribe = (
    fn: TickerCallback,
    options: SubscribeOptions = {}
  ): (() => void) => {
    if (subscribers.has(fn)) {
      unsubscribe(fn);
    }

    const maxFps = Math.max(1, options.maxFps ?? 30);
    const minIntervalMs = 1000 / maxFps;
    const now = runtime.now();
    const initialMs = wrapPeriodMs((options.initialElapsedSec ?? 0) * 1000);

    const entry: SubscriberEntry = {
      fn,
      maxFps,
      minIntervalMs,
      accumulatedMs: initialMs,
      activeStartMs: now,
      lastEmitMs: -Infinity,
      paused: false,
      stopObserver: null,
    };

    subscribers.set(fn, entry);
    if (options.pauseWhenOffscreen) {
      entry.stopObserver = observeOffscreenPause(options.pauseWhenOffscreen, fn);
    }

    attachVisibilityListener();
    ensureLoopRunning();

    return () => unsubscribe(fn);
  };

  const getStats = (): TickerStats => {
    const sampleCount = frameDeltasMs.length;
    const totalDelta = sampleCount > 0 ? frameDeltasMs.reduce((a, b) => a + b, 0) : 0;
    const avgFrameTimeMs = sampleCount > 0 ? totalDelta / sampleCount : 0;
    const fps = avgFrameTimeMs > 0 ? Math.round(1000 / avgFrameTimeMs) : 0;
    return {
      rafLoops: rafId !== 0 ? 1 : 0,
      activeSubscribers: countActiveSubscribers(),
      totalSubscribers: subscribers.size,
      avgFrameTimeMs,
      fps,
    };
  };

  return {
    subscribe,
    unsubscribe,
    setSubscriberPaused,
    observeOffscreenPause,
    getStats,
  };
}

const sharedTicker = createTicker();

export const subscribe = sharedTicker.subscribe;
export const unsubscribe = sharedTicker.unsubscribe;
export const setSubscriberPaused = sharedTicker.setSubscriberPaused;
export const observeOffscreenPause = sharedTicker.observeOffscreenPause;
export const getTickerStats = sharedTicker.getStats;
