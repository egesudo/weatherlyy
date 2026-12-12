import { useEffect, useState } from 'react';
import { FLAGS } from '../config/flags';
import {
  AmbientTelemetrySnapshot,
  getAmbientTelemetrySnapshot,
} from '../watercolor/ambient/ambientPainter';
import {
  getPaintMetricsSnapshot,
  PaintMetricsSnapshot,
} from '../watercolor/paintMetrics';
import { paintQueue, PaintQueueStats } from '../watercolor/paintQueue';
import { getScrubPerfStats, ScrubPerfStats } from '../watercolor/scrubScene';
import { getTickerStats, TickerStats } from '../watercolor/ticker';
import {
  getLiveCanvasCount,
  getSceneBundleCacheStats,
} from '../watercolor/watercolorEngine';

interface PerfSnapshot {
  ticker: TickerStats;
  cache: ReturnType<typeof getSceneBundleCacheStats>;
  queue: PaintQueueStats;
  paint: PaintMetricsSnapshot;
  ambient: AmbientTelemetrySnapshot;
  scrub: ScrubPerfStats;
  liveCanvases: number;
  longTaskCount: number;
  lastLongTaskMs: number | null;
}

export function PerfOverlay() {
  const [snapshot, setSnapshot] = useState<PerfSnapshot>(() => ({
    ticker: getTickerStats(),
    cache: getSceneBundleCacheStats(),
    queue: paintQueue.getStats(),
    paint: getPaintMetricsSnapshot(),
    ambient: getAmbientTelemetrySnapshot(),
    scrub: getScrubPerfStats(),
    liveCanvases: getLiveCanvasCount(),
    longTaskCount: 0,
    lastLongTaskMs: null,
  }));

  useEffect(() => {
    let longTasks = 0;
    let lastTaskMs: number | null = null;
    let observer: PerformanceObserver | null = null;

    if (
      typeof PerformanceObserver !== 'undefined' &&
      Array.isArray(PerformanceObserver.supportedEntryTypes) &&
      PerformanceObserver.supportedEntryTypes.includes('longtask')
    ) {
      try {
        observer = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          if (entries.length > 0) {
            longTasks += entries.length;
            lastTaskMs = Math.round(entries[entries.length - 1].duration);
          }
        });
        observer.observe({ entryTypes: ['longtask'] });
      } catch {
        observer = null;
      }
    }

    const intervalId = window.setInterval(() => {
      setSnapshot({
        ticker: getTickerStats(),
        cache: getSceneBundleCacheStats(),
        queue: paintQueue.getStats(),
        paint: getPaintMetricsSnapshot(),
        ambient: getAmbientTelemetrySnapshot(),
        scrub: getScrubPerfStats(),
        liveCanvases: getLiveCanvasCount(),
        longTaskCount: longTasks,
        lastLongTaskMs: lastTaskMs,
      });
    }, 500);

    return () => {
      window.clearInterval(intervalId);
      observer?.disconnect();
    };
  }, []);

  const {
    ticker,
    cache,
    queue,
    paint,
    ambient,
    scrub,
    liveCanvases,
    longTaskCount,
    lastLongTaskMs,
  } = snapshot;

  return (
    <aside
      aria-label="Geliştirici performans ölçümü"
      className="fixed bottom-16 right-3 md:bottom-3 z-50 pointer-events-none select-none rounded-[var(--radius-control)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)]/92 px-2.5 py-2 font-mono text-[11px] leading-snug text-[var(--ink-umber)] shadow-sm backdrop-blur-xs"
    >
      <div className="font-semibold text-[var(--ink-accent)]">PERF (dev)</div>
      <div className="tabular-nums">
        frame: {ticker.avgFrameTimeMs.toFixed(1)} ms · {ticker.fps} fps
      </div>
      <div className="tabular-nums">
        rAF loops: {ticker.rafLoops} · subs: {ticker.activeSubscribers}/{ticker.totalSubscribers}
      </div>
      <div className="tabular-nums">
        queue: {queue.queueLength} ({queue.jobsPerSec} jobs/s)
      </div>
      <div className="tabular-nums">
        icon p50/95: {paint.icon.p50Ms.toFixed(1)}/{paint.icon.p95Ms.toFixed(1)} ms
      </div>
      <div className="tabular-nums">
        hero p50/95: {paint.hero.p50Ms.toFixed(1)}/{paint.hero.p95Ms.toFixed(1)} ms
      </div>
      <div className="tabular-nums">
        cache: {cache.entries}+{cache.staticEntries} · {cache.totalEstimatedMb.toFixed(2)}/{cache.budgetMb} MB · canvases: {liveCanvases}
      </div>
      <div className="tabular-nums">
        ambient:{' '}
        {FLAGS.ambientV2 || ambient.enabled
          ? `L${ambient.level} · ${ambient.lastFrameMs.toFixed(2)} ms · ${ambient.spriteMb.toFixed(2)}/${ambient.budgetMb} MB`
          : 'off'}
      </div>
      <div className="tabular-nums">
        app renders/s: {scrub.appRendersPerSec} · scrub p50/95:{' '}
        {scrub.scrubFrameP50Ms.toFixed(1)}/{scrub.scrubFrameP95Ms.toFixed(1)} ms · scrub bundles:{' '}
        {scrub.scrubBundlesPainted}
      </div>
      <div className="tabular-nums">
        hit: {(paint.cacheHitRate * 100).toFixed(0)}% · evict: {paint.evictions}
      </div>
      <div className="tabular-nums">
        longtasks: {longTaskCount}
        {lastLongTaskMs !== null ? ` (last ${lastLongTaskMs} ms)` : ''}
      </div>
    </aside>
  );
}
