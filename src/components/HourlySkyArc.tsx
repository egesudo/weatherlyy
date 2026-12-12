import {
  KeyboardEvent,
  memo,
  PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { FLAGS } from '../config/flags';
import {
  scrubStore,
  scrubTimeToHourIndex,
  useScrubHour,
  useScrubMode,
} from '../state/scrubStore';
import { convertTemp, formatSpeed } from '../services/weatherApi';
import {
  buildBestWindow,
  describeSky,
  extractTimeHHMM,
  SkyDescription,
} from '../services/weatherLogicEngine';
import { HourlyPoint, SceneState, TemperatureUnit, TimeOfDayTone } from '../types/weather';
import { paintQueue } from '../watercolor/paintQueue';
import { buildHourlyScenes } from '../watercolor/scrubScene';
import {
  getCachedSceneBundleIfPresent,
  getHeroMaxDpr,
  getOrCreateSceneLayerBundle,
  getSceneBundleBudgetBytes,
  getSceneBundleCacheStats,
} from '../watercolor/watercolorEngine';
import { quantizeSceneCacheKey } from '../watercolor/watercolorTypes';
import { usePrefersReducedMotion } from './WatercolorCanvasWidgets';
import { WatercolorWeatherGlyph } from './WatercolorWeatherGlyph';

const PREWARM_HOURLY_BUNDLE_LIMIT = 6;
const HORIZON_EST_BYTES_AT_DPR1 = 1024 * 260 * 4 * 1.6;

interface HourlySkyArcProps {
  hourly: HourlyPoint[];
  unit: TemperatureUnit;
  paperTone?: TimeOfDayTone;
  precipitationBannerCue?: string | null;
  currentSky?: SkyDescription;
  latitude?: number;
  longitude?: number;
  utcOffsetSeconds?: number;
  scenesByHour?: readonly SceneState[];
  hideTimeRelativeCues?: boolean;
}

export function computeNextScrubHourFromKey(
  currentHour: number,
  key: string,
  maxHour = 23
): number | null {
  const max = Math.max(0, maxHour);
  const clamped = Math.max(0, Math.min(max, Math.round(currentHour)));
  switch (key) {
    case 'ArrowRight':
      return Math.min(max, clamped + 1);
    case 'ArrowLeft':
      return Math.max(0, clamped - 1);
    case 'PageUp':
      return Math.min(max, clamped + 6);
    case 'PageDown':
      return Math.max(0, clamped - 6);
    case 'Home':
      return 0;
    case 'End':
      return max;
    default:
      return null;
  }
}

export function formatScrubAriaValueText(
  pt: HourlyPoint,
  skyLabel: string,
  unit: TemperatureUnit
): string {
  const timeStr = extractTimeHHMM(pt.timeIso);
  const temp = convertTemp(pt.temperature, unit);
  return `${timeStr}, ${skyLabel}, ${temp}°`;
}

function buildSplineCoords(
  pts: HourlyPoint[],
  unit: TemperatureUnit,
  svgWidth: number,
  svgHeight: number,
  xForIndex: (idx: number, count: number) => number
) {
  const temps = pts.map((p) => convertTemp(p.temperature, unit));
  const minT = Math.min(...temps);
  const maxT = Math.max(...temps);
  const span = Math.max(maxT - minT, 4);
  const topY = 18;
  const bottomY = 74;

  const coords = pts.map((pt, i) => {
    const x = xForIndex(i, pts.length);
    const norm = (temps[i] - minT) / span;
    const y = bottomY - norm * (bottomY - topY);
    return { x, y, pt, temp: temps[i] };
  });

  const linePath = coords.reduce((acc, curr, idx, arr) => {
    if (idx === 0) return `M ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    const prev = arr[idx - 1];
    const cpX = ((prev.x + curr.x) / 2).toFixed(1);
    return `${acc} C ${cpX} ${prev.y.toFixed(1)}, ${cpX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }, '');

  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${svgHeight} L ${coords[0].x.toFixed(1)} ${svgHeight} Z`
      : '';

  return { coords, linePath, areaPath };
}

interface ScrubRailProps {
  points: readonly HourlyPoint[];
  skies: readonly SkyDescription[];
  unit: TemperatureUnit;
  onHourStep?: (hourIdx: number) => void;
}

const ScrubRail = memo(function ScrubRail({
  points,
  skies,
  unit,
  onHourStep,
}: ScrubRailProps) {
  const scrubHour = useScrubHour();
  const scrubMode = useScrubMode();
  const reducedMotion = usePrefersReducedMotion();
  const maxHour = Math.max(0, points.length - 1);
  const displayHour =
    scrubMode !== 'idle' && scrubHour !== null
      ? Math.max(0, Math.min(maxHour, scrubHour))
      : 0;

  const sliderRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const lastHapticHourRef = useRef<number | null>(null);
  const lastHapticMsRef = useRef<number>(-Infinity);

  // Sync smooth fractional thumb position via DOM refs (zero extra React re-renders)
  useEffect(() => {
    const syncVisualPosition = () => {
      const snap = scrubStore.getSnapshot();
      const rawT = snap.mode !== 'idle' && snap.t !== null ? snap.t : 0;
      const clampedT = Math.max(0, Math.min(maxHour, rawT));
      const pct = maxHour > 0 ? (clampedT / maxHour) * 100 : 0;
      if (thumbRef.current) {
        thumbRef.current.style.left = `${pct}%`;
      }
      if (progressRef.current) {
        progressRef.current.style.width = `${pct}%`;
      }
    };
    syncVisualPosition();
    return scrubStore.subscribe(syncVisualPosition);
  }, [maxHour]);

  const maybeNotifyUserHourChange = useCallback(
    (nextT: number) => {
      const hourIdx = scrubTimeToHourIndex(nextT, maxHour) ?? 0;
      if (lastHapticHourRef.current === hourIdx) return;
      lastHapticHourRef.current = hourIdx;

      onHourStep?.(hourIdx);

      const now =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (
        !reducedMotion &&
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function' &&
        now - lastHapticMsRef.current >= 80
      ) {
        lastHapticMsRef.current = now;
        try {
          navigator.vibrate(8);
        } catch {
          // Ignore unsupported vibrate errors
        }
      }
    },
    [maxHour, onHourStep, reducedMotion]
  );

  const clientXToScrubTime = (clientX: number, el: HTMLDivElement): number => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || maxHour <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * maxHour;
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic event environments
    }
    const t = clientXToScrubTime(e.clientX, e.currentTarget);
    scrubStore.setScrub(t);
    maybeNotifyUserHourChange(t);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const t = clientXToScrubTime(e.clientX, e.currentTarget);
    scrubStore.setScrub(t);
    maybeNotifyUserHourChange(t);
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    const t = clientXToScrubTime(e.clientX, e.currentTarget);
    scrubStore.pin(t);
    maybeNotifyUserHourChange(t);
  };

  const handlePointerCancel = (e: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    lastHapticHourRef.current = null;
    scrubStore.clear();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const nextHour = computeNextScrubHourFromKey(displayHour, e.key, maxHour);
    if (nextHour === null) return;
    e.preventDefault();
    scrubStore.pin(nextHour);
    maybeNotifyUserHourChange(nextHour);
  };

  const activePt = points[displayHour] ?? points[0];
  const activeSky = skies[displayHour] ?? skies[0];
  const ariaValueText =
    activePt && activeSky
      ? formatScrubAriaValueText(activePt, activeSky.label, unit)
      : '';

  return (
    <div className="mt-2 select-none">
      <div
        ref={sliderRef}
        role="slider"
        tabIndex={0}
        aria-label="Saatlik gökyüzü zaman çizelgesi"
        aria-valuemin={0}
        aria-valuemax={maxHour}
        aria-valuenow={displayHour}
        aria-valuetext={ariaValueText}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={handleKeyDown}
        className="relative flex min-h-[44px] w-full cursor-pointer items-center touch-none rounded-[var(--radius-control)] px-2 focus-visible:outline-2 focus-visible:outline-[var(--ink-sky)]"
      >
        <div className="relative h-1.5 w-full rounded-full bg-[var(--rule-pencil)]/55">
          <div
            ref={progressRef}
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--ink-accent)]/65"
            style={{ width: '0%' }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-between"
          >
            {points.map((pt, idx) => (
              <span
                key={pt.timeIso}
                className={`block w-px ${
                  idx % 6 === 0
                    ? 'h-3 bg-[var(--ink-walnut)]/65'
                    : 'h-1.5 bg-[var(--ink-pencil)]/45'
                }`}
              />
            ))}
          </div>
          <div
            ref={thumbRef}
            aria-hidden="true"
            style={{ left: '0%' }}
            className={`scrub-rail-thumb pointer-events-none absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--paper-ivory)] transition-transform duration-75 ${
              scrubMode === 'scrubbing'
                ? 'scale-115 bg-[var(--ink-accent)]'
                : scrubMode === 'pinned'
                  ? 'bg-[var(--ink-accent)]'
                  : 'bg-[var(--ink-walnut)]'
            }`}
          />
        </div>
      </div>
    </div>
  );
});

export const HourlySkyArc = memo(function HourlySkyArc({
  hourly,
  unit,
  paperTone = 'day',
  precipitationBannerCue,
  currentSky,
  latitude,
  longitude,
  utcOffsetSeconds,
  scenesByHour,
  hideTimeRelativeCues = false,
}: HourlySkyArcProps) {
  const mobilePoints = useMemo(() => hourly.slice(0, 24), [hourly]);
  const desktopPoints = useMemo(
    () => hourly.filter((_, idx) => idx % 2 === 0).slice(0, 12),
    [hourly]
  );

  const [selectedTimeIso, setSelectedTimeIso] = useState<string>(
    () => hourly[0]?.timeIso ?? ''
  );

  const firstTimeIso = hourly[0]?.timeIso ?? '';
  useEffect(() => {
    setSelectedTimeIso(firstTimeIso);
  }, [firstTimeIso]);

  const scrubHour = useScrubHour();
  const scrubMode = useScrubMode();
  const sectionRef = useRef<HTMLElement>(null);
  const mobileCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastMobileScrollMsRef = useRef<number>(-Infinity);

  const resolvedHourlyScenes = useMemo(() => {
    if (scenesByHour && scenesByHour.length > 0) return scenesByHour;
    return buildHourlyScenes(mobilePoints, latitude, longitude, utcOffsetSeconds);
  }, [scenesByHour, mobilePoints, latitude, longitude, utcOffsetSeconds]);

  const mobileSkies = useMemo(
    () =>
      mobilePoints.map((pt) => {
        if (pt.hourLabel === 'Şimdi' && currentSky) {
          return currentSky;
        }
        return describeSky({
          weatherCode: pt.weatherCode,
          cloudCover: pt.cloudCover ?? null,
          precipitation: pt.precipitation,
          isDay: pt.isDay,
          windSpeed: pt.windSpeed,
          temperature: pt.temperature,
          apparentTemperature: pt.apparentTemperature,
          timeIso: pt.timeIso,
          latitude,
          longitude,
          utcOffsetSeconds,
          paperTone,
        });
      }),
    [mobilePoints, currentSky, latitude, longitude, utcOffsetSeconds, paperTone]
  );

  const desktopSkies = useMemo(
    () =>
      desktopPoints.map((pt) => {
        if (pt.hourLabel === 'Şimdi' && currentSky) {
          return currentSky;
        }
        return describeSky({
          weatherCode: pt.weatherCode,
          cloudCover: pt.cloudCover ?? null,
          precipitation: pt.precipitation,
          isDay: pt.isDay,
          windSpeed: pt.windSpeed,
          temperature: pt.temperature,
          apparentTemperature: pt.apparentTemperature,
          timeIso: pt.timeIso,
          latitude,
          longitude,
          utcOffsetSeconds,
          paperTone,
        });
      }),
    [desktopPoints, currentSky, latitude, longitude, utcOffsetSeconds, paperTone]
  );

  const bestWindowLine = useMemo(
    () => (FLAGS.scrubV2 ? buildBestWindow(hourly, unit) : null),
    [hourly, unit]
  );

  const scrollMobileHourIntoView = useCallback((hourIdx: number) => {
    const now =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastMobileScrollMsRef.current < 100) return;
    lastMobileScrollMsRef.current = now;
    const btn = mobileCardRefs.current[hourIdx];
    if (btn && typeof btn.scrollIntoView === 'function') {
      btn.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
  }, []);

  // Prewarm up to 6 distinct hourly bundles nearest-first when HourlySkyArc enters view
  useEffect(() => {
    if (!FLAGS.scrubV2 || resolvedHourlyScenes.length === 0) return;
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    let disposed = false;
    let started = false;
    const queuedCancels: Array<() => void> = [];

    const cancelAll = () => {
      for (const cancel of queuedCancels) {
        cancel();
      }
      queuedCancels.length = 0;
    };

    const startPrewarm = () => {
      if (started || disposed) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const nav =
        typeof navigator !== 'undefined'
          ? (navigator as unknown as { connection?: { saveData?: boolean } })
          : undefined;
      if (nav?.connection?.saveData) return;

      started = true;
      const logicalW = 1024;
      const logicalH = 260;
      const dpr =
        typeof window !== 'undefined'
          ? Math.min(window.devicePixelRatio || 1, getHeroMaxDpr())
          : 1;
      const budgetBytes = getSceneBundleBudgetBytes();
      const cacheStats = getSceneBundleCacheStats();
      const estBundleBytes = HORIZON_EST_BYTES_AT_DPR1 * dpr * dpr;
      let projectedBytes = cacheStats.bytes + cacheStats.staticBytes;

      const seenKeys = new Set<string>();
      let queuedCount = 0;

      for (let i = 0; i < resolvedHourlyScenes.length; i++) {
        if (queuedCount >= PREWARM_HOURLY_BUNDLE_LIMIT) break;
        const targetScene = resolvedHourlyScenes[i];
        const key = quantizeSceneCacheKey(
          targetScene,
          `horizon:${logicalW}x${logicalH}:dpr${dpr}`
        );
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        if (
          getCachedSceneBundleIfPresent(
            targetScene,
            logicalW,
            logicalH,
            dpr,
            'horizon'
          )
        ) {
          continue;
        }

        if (projectedBytes + estBundleBytes > budgetBytes) {
          break;
        }
        projectedBytes += estBundleBytes;
        queuedCount += 1;

        const cancel = paintQueue.enqueue({
          key: `hourly-prewarm:${key}`,
          priority: 'background',
          isCurrent: () =>
            !disposed && !(typeof document !== 'undefined' && document.hidden),
          job: () =>
            getOrCreateSceneLayerBundle(
              targetScene,
              logicalW,
              logicalH,
              dpr,
              'horizon',
              {
                priority: 'background',
                isPrewarm: true,
                isCurrent: () =>
                  !disposed &&
                  !(typeof document !== 'undefined' && document.hidden),
              }
            ),
        });
        queuedCancels.push(cancel);
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          startPrewarm();
          observer.disconnect();
        }
      },
      { threshold: 0.05 }
    );
    observer.observe(el);

    return () => {
      disposed = true;
      observer.disconnect();
      cancelAll();
    };
  }, [resolvedHourlyScenes]);

  if (mobilePoints.length === 0) return null;

  const svgHeight = 92;

  // Mobile 24-hour smooth snap horizontal touch track (68px per hour column for 44px icon)
  const mobileColWidth = 68;
  const mobileSvgWidth = Math.max(mobilePoints.length * mobileColWidth, mobileColWidth);
  const mobileSpline = buildSplineCoords(
    mobilePoints,
    unit,
    mobileSvgWidth,
    svgHeight,
    (idx) => idx * mobileColWidth + mobileColWidth / 2
  );

  // Desktop 12-slot balanced editorial ribbon (every 2 hours across 24h)
  const desktopSvgWidth = 860;
  const desktopPadX = desktopSvgWidth / Math.max(desktopPoints.length * 2, 2);
  const desktopSpline = buildSplineCoords(
    desktopPoints,
    unit,
    desktopSvgWidth,
    svgHeight,
    (idx, count) =>
      desktopPadX + (idx / Math.max(count - 1, 1)) * (desktopSvgWidth - desktopPadX * 2)
  );

  const isScrubActive = FLAGS.scrubV2 && scrubMode !== 'idle' && scrubHour !== null;
  const clampedScrubHour = isScrubActive
    ? Math.max(0, Math.min(mobilePoints.length - 1, scrubHour!))
    : null;

  const activePointIndex =
    clampedScrubHour !== null
      ? clampedScrubHour
      : Math.max(
          0,
          mobilePoints.findIndex((p) => p.timeIso === selectedTimeIso)
        );

  const activePoint = mobilePoints[activePointIndex] ?? mobilePoints[0];
  const activeSky = mobileSkies[activePointIndex] ?? mobileSkies[0];

  const desktopFallbackIso =
    clampedScrubHour !== null
      ? desktopPoints[
          Math.min(desktopPoints.length - 1, Math.round(clampedScrubHour / 2))
        ]?.timeIso ?? ''
      : desktopPoints.find((p) => p.timeIso === selectedTimeIso)?.timeIso ??
        desktopPoints[0]?.timeIso ??
        '';

  return (
    <section
      ref={sectionRef}
      id="section-hourly"
      aria-labelledby="hourly-arc-heading"
      className="py-6 sm:py-8 scroll-mt-16 md:scroll-mt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4 sm:mb-5">
        <div>
          <h2
            id="hourly-arc-heading"
            className="font-editorial text-xl sm:text-2xl font-medium text-[var(--ink-umber)]"
          >
            Saatlik Tahmin
          </h2>
          {!hideTimeRelativeCues && FLAGS.scrubV2 && bestWindowLine && (
            <p className="mt-1 text-xs font-medium text-[var(--ink-walnut)]">
              {bestWindowLine}
            </p>
          )}
        </div>
        <p className="hidden md:block text-xs text-[var(--ink-pencil)]">
          {!hideTimeRelativeCues && precipitationBannerCue
            ? `${precipitationBannerCue} · İncelemek için bir saate dokunun`
            : 'Önümüzdeki 24 saat · İncelemek için bir saate dokunun'}
        </p>
        <p className="md:hidden text-xs text-[var(--ink-pencil)]">
          {!hideTimeRelativeCues && precipitationBannerCue
            ? `${precipitationBannerCue} · Yana kaydırın`
            : '24 saat için yana kaydırın'}
        </p>
      </div>

      {/* Dedicated Mobile 24-Hour Horizontal Snap Touch Scroller */}
      <div className="md:hidden">
        <div className="overflow-x-auto no-scrollbar snap-x snap-mandatory touch-pan-x overscroll-x-contain -mx-5 px-5">
          <div style={{ width: mobileSvgWidth }}>
            <div className="flex items-stretch">
              {mobileSpline.coords.map(({ pt, temp }, idx) => {
                const isSelected = pt.timeIso === activePoint.timeIso;
                const slotSky = mobileSkies[idx];
                return (
                  <button
                    key={pt.timeIso}
                    ref={(el) => {
                      mobileCardRefs.current[idx] = el;
                    }}
                    type="button"
                    onClick={() => {
                      if (FLAGS.scrubV2) {
                        scrubStore.pin(idx);
                      } else {
                        setSelectedTimeIso(pt.timeIso);
                      }
                    }}
                    aria-pressed={isSelected}
                    style={{ width: mobileColWidth }}
                    className={`snap-start shrink-0 flex min-h-[44px] flex-col items-center gap-1 rounded-[var(--radius-control)] py-2 px-1 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--ink-sky)] ${
                      isSelected ? 'bg-[var(--paper-wash)]/85' : 'active:bg-[var(--paper-wash)]/55'
                    }`}
                  >
                    <span
                      className={`text-xs whitespace-nowrap tabular-nums ${
                        isSelected ? 'font-medium text-[var(--ink-accent)]' : 'text-[var(--ink-pencil)]'
                      }`}
                    >
                      {pt.hourLabel}
                    </span>

                    <WatercolorWeatherGlyph
                      weatherCode={pt.weatherCode}
                      cloudCover={pt.cloudCover}
                      precipitation={pt.precipitation}
                      isDay={pt.isDay}
                      windSpeed={pt.windSpeed ?? 0}
                      paperTone={paperTone}
                      scene={slotSky.sceneParams}
                      label={slotSky.label}
                      size="sm"
                      priority={idx < 5 ? 'visible' : 'near'}
                    />

                    <span className="font-editorial text-lg tabular-nums text-[var(--ink-umber)]">
                      {temp}°
                    </span>

                    <span className="h-4 text-[11px] tabular-nums text-[var(--ink-sky)]">
                      {pt.precipitationProbability !== null && pt.precipitationProbability >= 15
                        ? `%${pt.precipitationProbability}`
                        : ''}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="relative mt-0.5">
              <svg
                viewBox={`0 0 ${mobileSvgWidth} ${svgHeight}`}
                preserveAspectRatio="none"
                style={{ width: mobileSvgWidth, height: 68 }}
                className="block overflow-visible"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="sky-ribbon-wash-mobile" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#F2DF9F" stopOpacity="0.34" />
                    <stop offset="45%" stopColor="#8FAEC2" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#6E818F" stopOpacity="0.24" />
                  </linearGradient>
                  <linearGradient id="sky-ribbon-fade-mobile" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#FFFFFF" stopOpacity="1" />
                    <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                  </linearGradient>
                  <mask id="ribbon-vertical-fade-mobile">
                    <rect width={mobileSvgWidth} height={svgHeight} fill="url(#sky-ribbon-fade-mobile)" />
                  </mask>
                </defs>

                <path
                  d={mobileSpline.areaPath}
                  fill="url(#sky-ribbon-wash-mobile)"
                  mask="url(#ribbon-vertical-fade-mobile)"
                />

                <line
                  x1={mobileColWidth / 2}
                  y1={svgHeight - 6}
                  x2={mobileSvgWidth - mobileColWidth / 2}
                  y2={svgHeight - 6}
                  stroke="var(--rule-pencil)"
                  strokeWidth="0.9"
                />

                <path
                  d={mobileSpline.linePath}
                  fill="none"
                  stroke="var(--ink-accent)"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />

                {mobileSpline.coords.map(({ x, y, pt }) => {
                  const isSelected = pt.timeIso === activePoint.timeIso;
                  return (
                    <g key={pt.timeIso}>
                      {isSelected && (
                        <circle cx={x} cy={y} r="9" fill="var(--ink-accent)" opacity="0.22" />
                      )}
                      <circle
                        cx={x}
                        cy={y}
                        r={isSelected ? '4' : '2.2'}
                        fill={isSelected ? 'var(--ink-accent)' : 'var(--paper-ivory)'}
                        stroke="var(--ink-accent)"
                        strokeWidth="1.4"
                      />
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        </div>

        {!hideTimeRelativeCues && FLAGS.scrubV2 && (
          <ScrubRail
            points={mobilePoints}
            skies={mobileSkies}
            unit={unit}
            onHourStep={scrollMobileHourIntoView}
          />
        )}
      </div>

      {/* Desktop Full-Span Editorial Atmospheric Ribbon */}
      <div className="hidden md:block">
        <div className="grid grid-cols-12 gap-1">
          {desktopSpline.coords.map(({ pt, temp }, idx) => {
            const isSelected = pt.timeIso === desktopFallbackIso;
            const slotSky = desktopSkies[idx];
            return (
              <button
                key={pt.timeIso}
                type="button"
                onClick={() => {
                  if (FLAGS.scrubV2) {
                    const mobileIdx = mobilePoints.findIndex(
                      (mp) => mp.timeIso === pt.timeIso
                    );
                    scrubStore.pin(mobileIdx >= 0 ? mobileIdx : idx * 2);
                  } else {
                    setSelectedTimeIso(pt.timeIso);
                  }
                }}
                aria-pressed={isSelected}
                className={`group flex min-h-[44px] flex-col items-center gap-1 rounded-[var(--radius-control)] py-2 px-1 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--ink-sky)] ${
                  isSelected ? 'bg-[var(--paper-wash)]/85' : 'hover:bg-[var(--paper-wash)]/45'
                }`}
              >
                <span
                  className={`text-xs whitespace-nowrap tabular-nums ${
                    isSelected ? 'font-medium text-[var(--ink-accent)]' : 'text-[var(--ink-pencil)]'
                  }`}
                >
                  {pt.hourLabel}
                </span>

                <WatercolorWeatherGlyph
                  weatherCode={pt.weatherCode}
                  cloudCover={pt.cloudCover}
                  precipitation={pt.precipitation}
                  isDay={pt.isDay}
                  windSpeed={pt.windSpeed ?? 0}
                  paperTone={paperTone}
                  scene={slotSky.sceneParams}
                  label={slotSky.label}
                  size="sm"
                  priority={idx < 5 ? 'visible' : 'near'}
                />

                <span className="font-editorial text-lg tabular-nums text-[var(--ink-umber)]">
                  {temp}°
                </span>

                <span className="h-4 text-[11px] tabular-nums text-[var(--ink-sky)]">
                  {pt.precipitationProbability !== null && pt.precipitationProbability >= 15
                    ? `%${pt.precipitationProbability}`
                    : ''}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative mt-1">
          <svg
            viewBox={`0 0 ${desktopSvgWidth} ${svgHeight}`}
            preserveAspectRatio="none"
            className="h-20 w-full overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="sky-ribbon-wash" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#F2DF9F" stopOpacity="0.34" />
                <stop offset="45%" stopColor="#8FAEC2" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#6E818F" stopOpacity="0.24" />
              </linearGradient>
              <linearGradient id="sky-ribbon-fade" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="1" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
              </linearGradient>
              <mask id="ribbon-vertical-fade">
                <rect width={desktopSvgWidth} height={svgHeight} fill="url(#sky-ribbon-fade)" />
              </mask>
            </defs>

            <path
              d={desktopSpline.areaPath}
              fill="url(#sky-ribbon-wash)"
              mask="url(#ribbon-vertical-fade)"
            />

            <line
              x1={desktopPadX}
              y1={svgHeight - 6}
              x2={desktopSvgWidth - desktopPadX}
              y2={svgHeight - 6}
              stroke="var(--rule-pencil)"
              strokeWidth="0.9"
            />

            <path
              d={desktopSpline.linePath}
              fill="none"
              stroke="var(--ink-accent)"
              strokeWidth="1.75"
              strokeLinecap="round"
            />

            {desktopSpline.coords.map(({ x, y, pt }) => {
              const isSelected = pt.timeIso === desktopFallbackIso;
              return (
                <g key={pt.timeIso}>
                  {isSelected && (
                    <circle cx={x} cy={y} r="9" fill="var(--ink-accent)" opacity="0.22" />
                  )}
                  <circle
                    cx={x}
                    cy={y}
                    r={isSelected ? '4' : '2.4'}
                    fill={isSelected ? 'var(--ink-accent)' : 'var(--paper-ivory)'}
                    stroke="var(--ink-accent)"
                    strokeWidth="1.4"
                  />
                </g>
              );
            })}
          </svg>
        </div>

        {!hideTimeRelativeCues && FLAGS.scrubV2 && (
          <ScrubRail
            points={mobilePoints}
            skies={mobileSkies}
            unit={unit}
          />
        )}
      </div>

      {/* Inline selected hour naturalist readout */}
      <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-[var(--ink-walnut)]">
        <span className="font-medium text-[var(--ink-umber)] tabular-nums">
          {activePoint.hourLabel}
        </span>
        <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
        <span>{activeSky.label}</span>
        {activePoint.apparentTemperature !== null && (
          <>
            <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
            <span className="tabular-nums">
              Hissedilen {convertTemp(activePoint.apparentTemperature, unit)}°
            </span>
          </>
        )}
        <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
        <span className="tabular-nums">
          Rüzgar {formatSpeed(activePoint.windSpeed, unit)}
        </span>
        <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
        <span className="tabular-nums">
          Yağış{' '}
          {activePoint.precipitationProbability !== null
            ? `%${activePoint.precipitationProbability}`
            : '—'}
          {activePoint.precipitation !== null && activePoint.precipitation > 0
            ? ` (${activePoint.precipitation.toFixed(1)} mm)`
            : ''}
        </span>
        {isScrubActive && (
          <button
            type="button"
            onClick={() => scrubStore.clear()}
            className="btn-almanac-ghost ml-1 px-2 py-0.5 text-xs underline decoration-[var(--ink-sky)]/55 underline-offset-4"
          >
            Şimdi&apos;ye dön
          </button>
        )}
      </div>
    </section>
  );
});
