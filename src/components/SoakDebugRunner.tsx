import { useEffect, useRef, useState } from 'react';
import { scrubStore } from '../state/scrubStore';
import { SceneState } from '../types/weather';
import { getTickerStats } from '../watercolor/ticker';
import {
  getLiveCanvasCount,
  getSceneBundleCacheStats,
} from '../watercolor/watercolorEngine';
import {
  ALL_WATERCOLOR_CONDITIONS,
  WatercolorCondition,
} from '../watercolor/watercolorTypes';

const DEFAULT_SOAK_MS = 10 * 60 * 1000;
const STEP_INTERVAL_MS = 2_000;
const SAMPLE_INTERVAL_MS = 10_000;

interface SoakSample {
  elapsedSec: number;
  heapMb: number | null;
  cacheMb: number;
  budgetMb: number;
  liveCanvases: number;
  tickerSubs: number;
  longTasks: number;
}

interface SoakDebugRunnerProps {
  onOverrideScene: (scene: SceneState | null) => void;
}

function buildConditionScene(
  condition: WatercolorCondition,
  isDay: boolean,
  step: number
): SceneState {
  const weatherCodeMap: Record<WatercolorCondition, number> = {
    clear: 0,
    mainlyClear: 1,
    partlyCloudy: 2,
    cloudy: 3,
    overcast: 3,
    fog: 45,
    drizzle: 53,
    lightRain: 61,
    heavyRain: 65,
    snow: 73,
    snowShowers: 85,
    thunderstorms: 95,
    windy: 2,
    sunrise: 1,
    sunset: 1,
  };
  const isStorm = condition === 'thunderstorms';
  const isSnow = condition === 'snow' || condition === 'snowShowers';
  const isRain =
    condition === 'drizzle' ||
    condition === 'lightRain' ||
    condition === 'heavyRain';

  return {
    cloud: condition === 'clear' ? 0.05 : condition === 'cloudy' ? 0.85 : 0.45,
    precipIntensity: isStorm ? 0.9 : isRain || isSnow ? 0.55 : 0,
    precipType: isStorm ? 'storm' : isSnow ? 'snow' : isRain ? 'rain' : 'none',
    isDay,
    sunElevation:
      condition === 'sunrise' || condition === 'sunset'
        ? 0.02
        : isDay
          ? 0.48
          : -0.35,
    moonPhase: ((step % 8) + 1) / 9,
    moonIlluminationPct: isDay ? 0 : 62,
    wind: condition === 'windy' ? 38 : 12,
    tempTint: isSnow ? 'cold' : 'mild',
    paperTone:
      condition === 'sunrise' || condition === 'sunset'
        ? 'twilight'
        : isDay
          ? 'day'
          : 'night',
    weatherCode: weatherCodeMap[condition],
  };
}

function readUsedHeapMb(): number | null {
  if (typeof performance === 'undefined') return null;
  const mem = (
    performance as unknown as { memory?: { usedJSHeapSize?: number } }
  ).memory;
  if (!mem || typeof mem.usedJSHeapSize !== 'number') return null;
  return mem.usedJSHeapSize / (1024 * 1024);
}

export function SoakDebugRunner({ onOverrideScene }: SoakDebugRunnerProps) {
  const [running, setRunning] = useState(true);
  const [stepCount, setStepCount] = useState(0);
  const [currentLabel, setCurrentLabel] = useState('');
  const [samples, setSamples] = useState<SoakSample[]>([]);
  const [verdict, setVerdict] = useState<'RUNNING' | 'PASS' | 'FAIL'>('RUNNING');
  const [verdictNote, setVerdictNote] = useState('10 dk test başlatıldı…');
  const onOverrideSceneRef = useRef(onOverrideScene);
  onOverrideSceneRef.current = onOverrideScene;

  useEffect(() => {
    if (!running) {
      onOverrideSceneRef.current(null);
      scrubStore.clear();
      return;
    }

    const totalMs = (() => {
      if (typeof window === 'undefined') return DEFAULT_SOAK_MS;
      const raw = Number(new URLSearchParams(window.location.search).get('soakSec'));
      return Number.isFinite(raw) && raw >= 10
        ? Math.min(DEFAULT_SOAK_MS, raw * 1000)
        : DEFAULT_SOAK_MS;
    })();

    const startedMs = Date.now();
    let step = 0;
    let longTasks = 0;
    let observer: PerformanceObserver | null = null;
    const collectedSamples: SoakSample[] = [];

    if (
      typeof PerformanceObserver !== 'undefined' &&
      Array.isArray(PerformanceObserver.supportedEntryTypes) &&
      PerformanceObserver.supportedEntryTypes.includes('longtask')
    ) {
      try {
        observer = new PerformanceObserver((list) => {
          longTasks += list.getEntries().length;
        });
        observer.observe({ entryTypes: ['longtask'] });
      } catch {
        observer = null;
      }
    }

    const recordSample = () => {
      const cache = getSceneBundleCacheStats();
      const ticker = getTickerStats();
      const sample: SoakSample = {
        elapsedSec: Math.round((Date.now() - startedMs) / 1000),
        heapMb: readUsedHeapMb(),
        cacheMb: cache.totalEstimatedMb,
        budgetMb: cache.budgetMb,
        liveCanvases: getLiveCanvasCount(),
        tickerSubs: ticker.activeSubscribers,
        longTasks,
      };
      collectedSamples.push(sample);
      setSamples([...collectedSamples]);
    };

    const evaluateVerdict = (reason: string) => {
      const latest = collectedSamples[collectedSamples.length - 1];
      const baseline = collectedSamples[Math.min(1, collectedSamples.length - 1)];
      if (!latest) {
        setVerdict('PASS');
        setVerdictNote(reason);
        return;
      }
      const cacheExceeded = latest.cacheMb > latest.budgetMb + 4;
      const canvasLeak = latest.liveCanvases > 180;
      const tickerLeak = latest.tickerSubs > 4;
      const heapJump =
        baseline?.heapMb &&
        latest.heapMb &&
        baseline.heapMb > 0 &&
        (latest.heapMb - baseline.heapMb) / baseline.heapMb > 0.35;

      const failed = cacheExceeded || canvasLeak || tickerLeak || Boolean(heapJump);
      setVerdict(failed ? 'FAIL' : 'PASS');
      setVerdictNote(
        failed
          ? `Sınır aşımı: cache=${latest.cacheMb.toFixed(1)}MB canvases=${latest.liveCanvases} subs=${latest.tickerSubs}`
          : `${reason} · canvases=${latest.liveCanvases}, cache=${latest.cacheMb.toFixed(1)}/${latest.budgetMb}MB, longtasks=${latest.longTasks}`
      );
    };

    const advanceStep = () => {
      const elapsedMs = Date.now() - startedMs;
      if (elapsedMs >= totalMs) {
        recordSample();
        evaluateVerdict('Tamamlandı');
        setRunning(false);
        return;
      }

      const condIdx = Math.floor(step / 2) % ALL_WATERCOLOR_CONDITIONS.length;
      const condition = ALL_WATERCOLOR_CONDITIONS[condIdx];
      const isDay = step % 2 === 0;
      const nextScene = buildConditionScene(condition, isDay, step);
      onOverrideSceneRef.current(nextScene);
      setStepCount(step + 1);
      setCurrentLabel(`${condition} (${isDay ? 'gündüz' : 'gece'})`);

      if (step > 0 && step % 5 === 0) {
        scrubStore.setScrub((step * 3) % 23);
      } else if (step % 5 === 1) {
        scrubStore.clear();
      }
      step += 1;
    };

    recordSample();
    advanceStep();

    const stepId = window.setInterval(advanceStep, STEP_INTERVAL_MS);
    const sampleId = window.setInterval(recordSample, SAMPLE_INTERVAL_MS);

    return () => {
      window.clearInterval(stepId);
      window.clearInterval(sampleId);
      observer?.disconnect();
      onOverrideSceneRef.current(null);
      scrubStore.clear();
    };
  }, [running]);

  const latest = samples[samples.length - 1];

  return (
    <aside
      aria-label="Geliştirici uzun süreli soak testi"
      className="fixed top-16 right-3 z-50 w-72 rounded-[var(--radius-control)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)]/95 p-3 font-mono text-[11px] leading-snug text-[var(--ink-umber)] shadow-sm backdrop-blur-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[var(--ink-accent)]">
          SOAK · {verdict}
        </span>
        {running ? (
          <button
            type="button"
            onClick={() => setRunning(false)}
            className="rounded border border-[var(--rule-pencil)] px-2 py-0.5 text-[10px] hover:bg-[var(--paper-wash)] cursor-pointer"
          >
            Durdur
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setVerdict('RUNNING');
              setSamples([]);
              setStepCount(0);
              setRunning(true);
            }}
            className="rounded border border-[var(--rule-pencil)] px-2 py-0.5 text-[10px] hover:bg-[var(--paper-wash)] cursor-pointer"
          >
            Yeniden başlat
          </button>
        )}
      </div>
      <div className="mt-1 text-[var(--ink-walnut)]">
        step {stepCount} · {currentLabel || 'bekliyor'}
      </div>
      {latest && (
        <div className="mt-1 tabular-nums text-[var(--ink-pencil)]">
          {latest.elapsedSec}s · canvases: {latest.liveCanvases} · cache:{' '}
          {latest.cacheMb.toFixed(2)}/{latest.budgetMb}MB · subs:{' '}
          {latest.tickerSubs} · long:{' '}
          {latest.longTasks}
          {latest.heapMb !== null ? ` · heap: ${latest.heapMb.toFixed(1)}MB` : ''}
        </div>
      )}
      <div className="mt-1 text-[10px] text-[var(--ink-umber)]">{verdictNote}</div>
    </aside>
  );
}
