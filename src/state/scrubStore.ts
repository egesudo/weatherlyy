import { useSyncExternalStore } from 'react';

export type ScrubMode = 'idle' | 'scrubbing' | 'pinned';

export interface ScrubState {
  t: number | null;
  mode: ScrubMode;
}

export const SCRUB_MIN_HOUR = 0;
export const SCRUB_MAX_HOUR = 23;
export const SCRUB_IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 min
export const SCRUB_HIDDEN_TIMEOUT_MS = 60 * 1000; // 60 s

export interface ScrubStoreRuntime {
  setTimeout: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
}

const DEFAULT_STATE: ScrubState = Object.freeze({
  t: null,
  mode: 'idle',
});

export function clampScrubTime(t: number, maxHour = SCRUB_MAX_HOUR): number {
  if (!Number.isFinite(t)) return SCRUB_MIN_HOUR;
  const max = Math.max(SCRUB_MIN_HOUR, maxHour);
  return Math.max(SCRUB_MIN_HOUR, Math.min(max, t));
}

export function scrubTimeToHourIndex(t: number | null, maxHour = SCRUB_MAX_HOUR): number | null {
  if (t === null || !Number.isFinite(t)) return null;
  const clamped = clampScrubTime(t, maxHour);
  return Math.max(SCRUB_MIN_HOUR, Math.min(maxHour, Math.round(clamped)));
}

export function createScrubStore(runtimeOverride?: Partial<ScrubStoreRuntime>) {
  const runtime: ScrubStoreRuntime = {
    setTimeout: runtimeOverride?.setTimeout ?? ((cb, ms) => globalThis.setTimeout(cb, ms)),
    clearTimeout: runtimeOverride?.clearTimeout ?? ((id) => globalThis.clearTimeout(id)),
  };

  let state: ScrubState = DEFAULT_STATE;
  const listeners = new Set<() => void>();
  let idleTimerId: ReturnType<typeof setTimeout> | null = null;
  let hiddenTimerId: ReturnType<typeof setTimeout> | null = null;
  let activeContextKey: string | null = null;

  const cancelIdleTimer = () => {
    if (idleTimerId !== null) {
      runtime.clearTimeout(idleTimerId);
      idleTimerId = null;
    }
  };

  const cancelHiddenTimer = () => {
    if (hiddenTimerId !== null) {
      runtime.clearTimeout(hiddenTimerId);
      hiddenTimerId = null;
    }
  };

  const notify = () => {
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  const clear = () => {
    cancelIdleTimer();
    cancelHiddenTimer();
    if (state.mode === 'idle' && state.t === null) return;
    state = DEFAULT_STATE;
    notify();
  };

  const armIdleTimer = () => {
    cancelIdleTimer();
    idleTimerId = runtime.setTimeout(() => {
      idleTimerId = null;
      clear();
    }, SCRUB_IDLE_TIMEOUT_MS);
  };

  const setScrub = (t: number) => {
    const nextT = clampScrubTime(t);
    if (state.mode === 'scrubbing' && state.t === nextT) {
      armIdleTimer();
      return;
    }
    state = { t: nextT, mode: 'scrubbing' };
    armIdleTimer();
    notify();
  };

  const pin = (t?: number) => {
    const baseT = typeof t === 'number' ? t : state.t ?? 0;
    const nextT = clampScrubTime(baseT);
    if (state.mode === 'pinned' && state.t === nextT) {
      armIdleTimer();
      return;
    }
    state = { t: nextT, mode: 'pinned' };
    armIdleTimer();
    notify();
  };

  const handleVisibilityChange = (hidden: boolean) => {
    if (hidden) {
      if (state.mode === 'idle' || hiddenTimerId !== null) return;
      hiddenTimerId = runtime.setTimeout(() => {
        hiddenTimerId = null;
        clear();
      }, SCRUB_HIDDEN_TIMEOUT_MS);
    } else {
      cancelHiddenTimer();
    }
  };

  const syncContext = (nextContextKey: string | null) => {
    if (activeContextKey === null) {
      activeContextKey = nextContextKey;
      return;
    }
    if (nextContextKey !== activeContextKey) {
      activeContextKey = nextContextKey;
      clear();
    }
  };

  const getSnapshot = (): ScrubState => state;

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const destroy = () => {
    cancelIdleTimer();
    cancelHiddenTimer();
    listeners.clear();
  };

  return {
    getSnapshot,
    subscribe,
    setScrub,
    pin,
    clear,
    handleVisibilityChange,
    syncContext,
    destroy,
  };
}

export const scrubStore = createScrubStore();

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    scrubStore.handleVisibilityChange(document.hidden);
  });
}

export function useScrubActive(): boolean {
  return useSyncExternalStore(
    scrubStore.subscribe,
    () => {
      const snap = scrubStore.getSnapshot();
      return snap.mode !== 'idle' && snap.t !== null;
    },
    () => false
  );
}

export function useScrubHour(): number | null {
  return useSyncExternalStore(
    scrubStore.subscribe,
    () => {
      const snap = scrubStore.getSnapshot();
      if (snap.mode === 'idle' || snap.t === null) return null;
      return scrubTimeToHourIndex(snap.t);
    },
    () => null
  );
}

export function useScrubMode(): ScrubMode {
  return useSyncExternalStore(
    scrubStore.subscribe,
    () => scrubStore.getSnapshot().mode,
    () => 'idle'
  );
}
