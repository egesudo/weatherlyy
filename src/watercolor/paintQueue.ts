import { safeRun } from '../utils/safeRun';

export type PaintPriority = 'visible' | 'near' | 'background';

export interface PaintJobWaiter<T = unknown> {
  token?: unknown;
  isCurrent?: () => boolean;
  onComplete?: (result: T) => void;
}

export interface EnqueuePaintOptions<T = unknown> {
  key: string;
  priority: PaintPriority;
  job: () => T;
  token?: unknown;
  isCurrent?: () => boolean;
  onComplete?: (result: T) => void;
}

export interface PaintQueueStats {
  queueLength: number;
  visibleLength: number;
  nearLength: number;
  backgroundLength: number;
  completedJobs: number;
  jobsPerSec: number;
  slicesRun: number;
  schedulerBackend: 'postTask' | 'requestIdleCallback' | 'MessageChannel' | 'custom';
}

export interface PaintQueueOptions {
  now?: () => number;
  sliceBudgetMs?: number;
  scheduleSlice?: (run: () => void, priority: PaintPriority) => () => void;
}

interface InternalQueueEntry<T = unknown> {
  key: string;
  priority: PaintPriority;
  job: () => T;
  generation: number;
  waiters: Array<PaintJobWaiter<T>>;
}

interface SchedulerApi {
  postTask?: (
    cb: () => void,
    options?: { priority?: 'user-blocking' | 'user-visible' | 'background' }
  ) => Promise<unknown>;
}

const PRIORITY_RANK: Record<PaintPriority, number> = {
  visible: 3,
  near: 2,
  background: 1,
};

const DEFAULT_SLICE_BUDGET_MS = 6;

function detectSchedulerBackend(): PaintQueueStats['schedulerBackend'] {
  const g = globalThis as unknown as {
    scheduler?: SchedulerApi;
    requestIdleCallback?: unknown;
    MessageChannel?: unknown;
  };
  if (typeof g.scheduler?.postTask === 'function') return 'postTask';
  if (typeof g.requestIdleCallback === 'function') return 'requestIdleCallback';
  return 'MessageChannel';
}

function createDefaultSliceScheduler(): (run: () => void, priority: PaintPriority) => () => void {
  let channel: MessageChannel | null = null;

  return (run: () => void, priority: PaintPriority) => {
    let cancelled = false;
    const invoke = () => {
      if (!cancelled) run();
    };

    const g = globalThis as unknown as {
      scheduler?: SchedulerApi;
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
      MessageChannel?: typeof MessageChannel;
    };

    if (typeof g.scheduler?.postTask === 'function') {
      const taskPriority =
        priority === 'visible'
          ? 'user-blocking'
          : priority === 'near'
            ? 'user-visible'
            : 'background';
      void g.scheduler.postTask(invoke, { priority: taskPriority }).catch(() => {
        // Ignore cancelled/rejected task errors
      });
      return () => {
        cancelled = true;
      };
    }

    if (typeof g.requestIdleCallback === 'function') {
      const idleId = g.requestIdleCallback(invoke, {
        timeout: priority === 'visible' ? 16 : priority === 'near' ? 48 : 120,
      });
      return () => {
        cancelled = true;
        g.cancelIdleCallback?.(idleId);
      };
    }

    if (typeof g.MessageChannel === 'function') {
      if (!channel) {
        channel = new g.MessageChannel();
      }
      const ch = channel;
      const onMsg = () => {
        ch.port1.removeEventListener?.('message', onMsg);
        invoke();
      };
      if (typeof ch.port1.addEventListener === 'function') {
        ch.port1.addEventListener('message', onMsg);
        ch.port1.start?.();
      } else {
        ch.port1.onmessage = () => {
          ch.port1.onmessage = null;
          invoke();
        };
      }
      ch.port2.postMessage(null);
      return () => {
        cancelled = true;
        if (typeof ch.port1.removeEventListener === 'function') {
          ch.port1.removeEventListener('message', onMsg);
        } else {
          ch.port1.onmessage = null;
        }
      };
    }

    const timer = setTimeout(invoke, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  };
}

export function createPaintQueue(options?: PaintQueueOptions) {
  const now =
    options?.now ??
    (() =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now());
  const sliceBudgetMs = options?.sliceBudgetMs ?? DEFAULT_SLICE_BUDGET_MS;
  const scheduleSlice = options?.scheduleSlice ?? createDefaultSliceScheduler();
  const schedulerBackend: PaintQueueStats['schedulerBackend'] = options?.scheduleSlice
    ? 'custom'
    : detectSchedulerBackend();

  const queues: Record<PaintPriority, InternalQueueEntry[]> = {
    visible: [],
    near: [],
    background: [],
  };
  const byKey = new Map<string, InternalQueueEntry>();
  const generations = new Map<string, number>();

  let scheduledCancel: (() => void) | null = null;
  let isScheduled = false;
  let completedJobs = 0;
  let slicesRun = 0;
  const recentCompletionTimestamps: number[] = [];

  function totalPending(): number {
    return queues.visible.length + queues.near.length + queues.background.length;
  }

  function highestPendingPriority(): PaintPriority {
    if (queues.visible.length > 0) return 'visible';
    if (queues.near.length > 0) return 'near';
    return 'background';
  }

  function nextGeneration(key: string): number {
    const next = (generations.get(key) ?? 0) + 1;
    generations.set(key, next);
    return next;
  }

  function removeEntryFromBucket(entry: InternalQueueEntry): void {
    const bucket = queues[entry.priority];
    const idx = bucket.indexOf(entry);
    if (idx >= 0) bucket.splice(idx, 1);
  }

  function ensureScheduled(): void {
    if (isScheduled || totalPending() === 0) return;
    isScheduled = true;
    const priority = highestPendingPriority();
    scheduledCancel = scheduleSlice(() => {
      isScheduled = false;
      scheduledCancel = null;
      runSlice();
    }, priority);
  }

  function popNext(): InternalQueueEntry | undefined {
    const entry =
      queues.visible.shift() ?? queues.near.shift() ?? queues.background.shift();
    if (entry) {
      byKey.delete(entry.key);
    }
    return entry;
  }

  function hasLiveWaiter(entry: InternalQueueEntry): boolean {
    if (generations.get(entry.key) !== entry.generation) return false;
    if (entry.waiters.length === 0) return true;
    return entry.waiters.some((w) => !w.isCurrent || w.isCurrent());
  }

  function pruneStamps(currentNow: number): void {
    const cutoff = currentNow - 1000;
    while (recentCompletionTimestamps.length > 0 && recentCompletionTimestamps[0] < cutoff) {
      recentCompletionTimestamps.shift();
    }
  }

  function runSlice(): void {
    if (totalPending() === 0) return;
    const sliceStart = now();
    slicesRun += 1;

    while (totalPending() > 0) {
      const entry = popNext();
      if (!entry) break;
      if (!hasLiveWaiter(entry)) {
        continue;
      }

      let jobFailed = false;
      const result = safeRun(
        () => entry.job(),
        () => {
          jobFailed = true;
        }
      );
      const stillCurrentGen = generations.get(entry.key) === entry.generation;
      if (!jobFailed && stillCurrentGen && result !== undefined) {
        for (const waiter of entry.waiters) {
          if (!waiter.isCurrent || waiter.isCurrent()) {
            safeRun(() => waiter.onComplete?.(result));
          }
        }
      }

      const finishedAt = now();
      completedJobs += 1;
      recentCompletionTimestamps.push(finishedAt);
      pruneStamps(finishedAt);

      if (finishedAt - sliceStart >= sliceBudgetMs) {
        break;
      }
    }

    if (totalPending() > 0) {
      ensureScheduled();
    }
  }

  function enqueue<T>(opts: EnqueuePaintOptions<T>): () => void {
    const existing = byKey.get(opts.key) as InternalQueueEntry<T> | undefined;
    const waiter: PaintJobWaiter<T> = {
      token: opts.token,
      isCurrent: opts.isCurrent,
      onComplete: opts.onComplete,
    };

    if (existing) {
      if (PRIORITY_RANK[opts.priority] > PRIORITY_RANK[existing.priority]) {
        removeEntryFromBucket(existing as InternalQueueEntry);
        existing.priority = opts.priority;
        queues[opts.priority].push(existing as InternalQueueEntry);
      }
      existing.job = opts.job;
      if (opts.onComplete || opts.isCurrent || opts.token !== undefined) {
        existing.waiters.push(waiter);
      }
      ensureScheduled();

      return () => {
        const wIdx = existing.waiters.indexOf(waiter);
        if (wIdx >= 0) existing.waiters.splice(wIdx, 1);
        if (existing.waiters.length === 0) {
          cancel(opts.key);
        }
      };
    }

    const generation = nextGeneration(opts.key);
    const waiters: Array<PaintJobWaiter<T>> =
      opts.onComplete || opts.isCurrent || opts.token !== undefined ? [waiter] : [];

    const entry: InternalQueueEntry<T> = {
      key: opts.key,
      priority: opts.priority,
      job: opts.job,
      generation,
      waiters,
    };

    byKey.set(opts.key, entry as InternalQueueEntry);
    queues[opts.priority].push(entry as InternalQueueEntry);
    ensureScheduled();

    return () => {
      const wIdx = entry.waiters.indexOf(waiter);
      if (wIdx >= 0) entry.waiters.splice(wIdx, 1);
      if (entry.waiters.length === 0) {
        cancel(opts.key);
      }
    };
  }

  function cancel(key: string): boolean {
    nextGeneration(key);
    const entry = byKey.get(key);
    if (!entry) return false;
    byKey.delete(key);
    removeEntryFromBucket(entry);
    if (totalPending() === 0 && scheduledCancel) {
      scheduledCancel();
      scheduledCancel = null;
      isScheduled = false;
    }
    return true;
  }

  function clear(): void {
    for (const key of byKey.keys()) {
      nextGeneration(key);
    }
    byKey.clear();
    queues.visible.length = 0;
    queues.near.length = 0;
    queues.background.length = 0;
    if (scheduledCancel) {
      scheduledCancel();
      scheduledCancel = null;
    }
    isScheduled = false;
  }

  function getStats(): PaintQueueStats {
    pruneStamps(now());
    return {
      queueLength: totalPending(),
      visibleLength: queues.visible.length,
      nearLength: queues.near.length,
      backgroundLength: queues.background.length,
      completedJobs,
      jobsPerSec: recentCompletionTimestamps.length,
      slicesRun,
      schedulerBackend,
    };
  }

  return {
    enqueue,
    cancel,
    clear,
    getStats,
  };
}

export const paintQueue = createPaintQueue();
