export type PaintMetricKind = 'icon' | 'hero';

export interface KindDurationStats {
  count: number;
  p50Ms: number;
  p95Ms: number;
}

export interface PaintMetricsSnapshot {
  icon: KindDurationStats;
  hero: KindDurationStats;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRate: number;
  evictions: number;
}

const MAX_SAMPLES = 128;
const samples: Record<PaintMetricKind, number[]> = {
  icon: [],
  hero: [],
};

let cacheHits = 0;
let cacheMisses = 0;
let evictions = 0;
let markSeq = 0;

function computePercentile(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(pct * sorted.length) - 1)
  );
  return Number(sorted[idx].toFixed(2));
}

function summarizeSamples(list: number[]): KindDurationStats {
  if (list.length === 0) {
    return { count: 0, p50Ms: 0, p95Ms: 0 };
  }
  const sorted = list.slice().sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50Ms: computePercentile(sorted, 0.5),
    p95Ms: computePercentile(sorted, 0.95),
  };
}

export function recordPaintDuration(kind: PaintMetricKind, durationMs: number): void {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  const bucket = samples[kind];
  bucket.push(durationMs);
  if (bucket.length > MAX_SAMPLES) {
    bucket.shift();
  }
}

export function measurePaintWithMarks<T>(
  kind: PaintMetricKind,
  label: string,
  fn: () => T
): T {
  const hasPerf =
    typeof performance !== 'undefined' && typeof performance.now === 'function';
  const canMark =
    hasPerf &&
    typeof performance.mark === 'function' &&
    typeof performance.measure === 'function';

  const id = ++markSeq;
  const startMark = `paint:${kind}:${label}:${id}:start`;
  const endMark = `paint:${kind}:${label}:${id}:end`;
  const measureName = `paint:${kind}:${label}:${id}`;

  const t0 = hasPerf ? performance.now() : Date.now();
  if (canMark) {
    try {
      performance.mark(startMark);
    } catch {
      // ignore mark failure
    }
  }

  try {
    return fn();
  } finally {
    let measuredDuration: number | null = null;
    if (canMark) {
      try {
        performance.mark(endMark);
        const entry = performance.measure(measureName, startMark, endMark) as
          | PerformanceMeasure
          | undefined;
        if (entry && typeof entry.duration === 'number') {
          measuredDuration = entry.duration;
        } else if (typeof performance.getEntriesByName === 'function') {
          const entries = performance.getEntriesByName(measureName, 'measure');
          if (entries.length > 0) {
            measuredDuration = entries[entries.length - 1].duration;
          }
        }
      } catch {
        measuredDuration = null;
      } finally {
        try {
          performance.clearMarks?.(startMark);
          performance.clearMarks?.(endMark);
          performance.clearMeasures?.(measureName);
        } catch {
          // ignore cleanup failure
        }
      }
    }

    if (measuredDuration === null) {
      const t1 = hasPerf ? performance.now() : Date.now();
      measuredDuration = Math.max(0, t1 - t0);
    }
    recordPaintDuration(kind, measuredDuration);
  }
}

export function recordCacheLookup(hit: boolean): void {
  if (hit) cacheHits += 1;
  else cacheMisses += 1;
}

export function recordCacheEviction(count = 1): void {
  evictions += Math.max(0, count);
}

export function getPaintMetricsSnapshot(): PaintMetricsSnapshot {
  const totalLookups = cacheHits + cacheMisses;
  return {
    icon: summarizeSamples(samples.icon),
    hero: summarizeSamples(samples.hero),
    cacheHits,
    cacheMisses,
    cacheHitRate: totalLookups > 0 ? cacheHits / totalLookups : 1,
    evictions,
  };
}

export function resetPaintMetrics(): void {
  samples.icon.length = 0;
  samples.hero.length = 0;
  cacheHits = 0;
  cacheMisses = 0;
  evictions = 0;
}
