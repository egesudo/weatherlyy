import { useEffect, useMemo, useState } from 'react';
import { convertTemp, formatSpeed } from '../services/weatherApi';
import { describeSky, SkyDescription } from '../services/weatherLogicEngine';
import { HourlyPoint, TemperatureUnit, TimeOfDayTone } from '../types/weather';
import { WatercolorWeatherGlyph } from './WatercolorWeatherGlyph';

interface HourlySkyArcProps {
  hourly: HourlyPoint[];
  unit: TemperatureUnit;
  paperTone?: TimeOfDayTone;
  precipitationBannerCue?: string | null;
  currentSky?: SkyDescription;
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

export function HourlySkyArc({
  hourly,
  unit,
  paperTone = 'day',
  precipitationBannerCue,
  currentSky,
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

  if (mobilePoints.length === 0) return null;

  const resolvePointSky = (pt: HourlyPoint): SkyDescription => {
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
      paperTone,
    });
  };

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

  const activePoint =
    mobilePoints.find((p) => p.timeIso === selectedTimeIso) ?? mobilePoints[0];
  const activeSky = resolvePointSky(activePoint);

  const desktopFallbackIso =
    desktopPoints.find((p) => p.timeIso === selectedTimeIso)?.timeIso ??
    desktopPoints[0]?.timeIso ??
    '';

  return (
    <section
      id="section-hourly"
      aria-labelledby="hourly-arc-heading"
      className="py-6 sm:py-8 scroll-mt-16 md:scroll-mt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4 sm:mb-5">
        <h2
          id="hourly-arc-heading"
          className="font-editorial text-xl sm:text-2xl font-medium text-[var(--ink-umber)]"
        >
          Saatlik Tahmin
        </h2>
        <p className="hidden md:block text-xs text-[var(--ink-pencil)]">
          {precipitationBannerCue
            ? `${precipitationBannerCue} · İncelemek için bir saate dokunun`
            : 'Önümüzdeki 24 saat · İncelemek için bir saate dokunun'}
        </p>
        <p className="md:hidden text-xs text-[var(--ink-pencil)]">
          {precipitationBannerCue
            ? `${precipitationBannerCue} · Yana kaydırın`
            : '24 saat için yana kaydırın'}
        </p>
      </div>

      {/* Dedicated Mobile 24-Hour Horizontal Snap Touch Scroller */}
      <div className="md:hidden overflow-x-auto no-scrollbar snap-x snap-mandatory touch-pan-x overscroll-x-contain -mx-5 px-5">
        <div style={{ width: mobileSvgWidth }}>
          <div className="flex items-stretch">
            {mobileSpline.coords.map(({ pt, temp }) => {
              const isSelected = pt.timeIso === activePoint.timeIso;
              const slotSky = resolvePointSky(pt);
              return (
                <button
                  key={pt.timeIso}
                  type="button"
                  onClick={() => setSelectedTimeIso(pt.timeIso)}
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

      {/* Desktop Full-Span Editorial Atmospheric Ribbon */}
      <div className="hidden md:block">
        <div className="grid grid-cols-12 gap-1">
          {desktopSpline.coords.map(({ pt, temp }) => {
            const isSelected = pt.timeIso === desktopFallbackIso;
            const slotSky = resolvePointSky(pt);
            return (
              <button
                key={pt.timeIso}
                type="button"
                onClick={() => setSelectedTimeIso(pt.timeIso)}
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
      </div>
    </section>
  );
}
