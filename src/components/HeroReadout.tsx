import { memo, ReactNode } from 'react';
import { FLAGS } from '../config/flags';
import { scrubStore, useScrubHour, useScrubMode } from '../state/scrubStore';
import { convertTemp } from '../services/weatherApi';
import { describeSky, extractTimeHHMM } from '../services/weatherLogicEngine';
import { DailyForecast, HourlyPoint, TemperatureUnit, WeatherBundle } from '../types/weather';

interface HeroConditionSubtitleProps {
  weather: WeatherBundle;
  liveLabel: string;
  isOffline: boolean;
  isStaleData: boolean;
}

export const HeroConditionSubtitle = memo(function HeroConditionSubtitle({
  weather,
  liveLabel,
  isOffline,
  isStaleData,
}: HeroConditionSubtitleProps) {
  const scrubHour = useScrubHour();
  const scrubMode = useScrubMode();
  const activeHour =
    FLAGS.scrubV2 && scrubMode !== 'idle' && scrubHour !== null
      ? Math.min(Math.max(0, scrubHour), Math.max(0, weather.hourly.length - 1))
      : null;

  const activePoint: HourlyPoint | null =
    activeHour !== null ? weather.hourly[activeHour] ?? null : null;

  const displayLabel = activePoint
    ? activeHour === 0 && activePoint.hourLabel === 'Şimdi'
      ? liveLabel
      : describeSky({
          weatherCode: activePoint.weatherCode,
          cloudCover: activePoint.cloudCover ?? null,
          precipitation: activePoint.precipitation,
          isDay: activePoint.isDay,
          windSpeed: activePoint.windSpeed,
          temperature: activePoint.temperature,
          apparentTemperature: activePoint.apparentTemperature,
          timeIso: activePoint.timeIso,
          latitude: weather.place.latitude,
          longitude: weather.place.longitude,
          utcOffsetSeconds: weather.utcOffsetSeconds,
        }).label
    : liveLabel;

  const previewTime = activePoint ? extractTimeHHMM(activePoint.timeIso) : null;

  return (
    <div className="flex flex-wrap items-center justify-center gap-1.5 text-sm">
      <p
        key={scrubMode === 'scrubbing' ? 'scrub' : displayLabel}
        className={`font-medium text-[var(--ink-sky)] ${
          scrubMode !== 'scrubbing' ? 'animate-condition-settle' : ''
        }`}
      >
        {displayLabel}
      </p>
      {previewTime && (
        <>
          <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
          <span className="text-xs font-medium text-[var(--ink-accent)] tabular-nums">
            {previewTime} tahmini
          </span>
        </>
      )}
      {(isOffline || isStaleData) && (
        <>
          <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
          <span className="text-xs font-medium text-[var(--ink-accent)]">
            güncel değil
          </span>
        </>
      )}
    </div>
  );
});

interface HeroReadoutProps {
  variant: 'mobile' | 'desktop';
  weather: WeatherBundle;
  todayForecast?: DailyForecast;
  liveLabel: string;
  unit: TemperatureUnit;
  illustration?: ReactNode;
}

export const HeroReadout = memo(function HeroReadout({
  variant,
  weather,
  todayForecast,
  liveLabel,
  unit,
  illustration,
}: HeroReadoutProps) {
  const scrubHour = useScrubHour();
  const scrubMode = useScrubMode();
  const isScrubbingActive = FLAGS.scrubV2 && scrubMode !== 'idle' && scrubHour !== null;

  const clampedIdx =
    isScrubbingActive && weather.hourly.length > 0
      ? Math.min(Math.max(0, scrubHour!), weather.hourly.length - 1)
      : null;

  const activePoint: HourlyPoint | null =
    clampedIdx !== null ? weather.hourly[clampedIdx] ?? null : null;

  const displayTempC = activePoint ? activePoint.temperature : weather.current.temperature;
  const displayApparentC = activePoint
    ? activePoint.apparentTemperature
    : weather.current.apparentTemperature;

  const displayCondition = activePoint
    ? clampedIdx === 0 && activePoint.hourLabel === 'Şimdi'
      ? liveLabel
      : describeSky({
          weatherCode: activePoint.weatherCode,
          cloudCover: activePoint.cloudCover ?? null,
          precipitation: activePoint.precipitation,
          isDay: activePoint.isDay,
          windSpeed: activePoint.windSpeed,
          temperature: activePoint.temperature,
          apparentTemperature: activePoint.apparentTemperature,
          timeIso: activePoint.timeIso,
          latitude: weather.place.latitude,
          longitude: weather.place.longitude,
          utcOffsetSeconds: weather.utcOffsetSeconds,
        }).label
    : liveLabel;

  const forecastTimeLabel = activePoint ? extractTimeHHMM(activePoint.timeIso) : null;

  if (variant === 'mobile') {
    return (
      <>
        <div className="flex items-center justify-center gap-3">
          {illustration}
          <div className="flex items-baseline justify-center gap-1.5">
            <span className="font-editorial text-[4.25rem] leading-[0.88] tracking-tight tabular-nums text-[var(--ink-umber)]">
              {convertTemp(displayTempC, unit)}°
            </span>
            <span className="font-editorial text-xl text-[var(--ink-pencil)]">
              {unit}
            </span>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-sm text-[var(--ink-walnut)]">
          {displayApparentC !== null && (
            <span className="tabular-nums">
              Hissedilen {convertTemp(displayApparentC, unit)}°
            </span>
          )}
          {displayApparentC !== null && todayForecast && (
            <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
          )}
          {todayForecast && (
            <span className="tabular-nums">
              En düşük {convertTemp(todayForecast.tempMin, unit)}° · En yüksek{' '}
              {convertTemp(todayForecast.tempMax, unit)}°
            </span>
          )}
        </div>

        {forecastTimeLabel && (
          <div className="mt-1.5 flex items-center justify-center gap-2 text-xs animate-condition-settle">
            <span className="font-medium text-[var(--ink-accent)] tabular-nums">
              {forecastTimeLabel} tahmini
            </span>
            <button
              type="button"
              onClick={() => scrubStore.clear()}
              className="btn-almanac-ghost px-2 py-0.5 text-xs underline decoration-[var(--ink-sky)]/55 underline-offset-4"
            >
              Şimdi&apos;ye dön
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <div>
      <div className="flex items-baseline gap-2">
        <span className="font-editorial text-[5.5rem] lg:text-[6.25rem] leading-[0.9] tracking-tight tabular-nums text-[var(--ink-umber)]">
          {convertTemp(displayTempC, unit)}°
        </span>
        <span className="font-editorial text-2xl text-[var(--ink-pencil)]">
          {unit}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2.5 text-sm text-[var(--ink-walnut)]">
        <span
          key={scrubMode === 'scrubbing' ? 'scrub' : displayCondition}
          className={`font-medium text-[var(--ink-umber)] ${
            scrubMode !== 'scrubbing' ? 'animate-condition-settle' : ''
          }`}
        >
          {displayCondition}
        </span>
        {displayApparentC !== null && (
          <>
            <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
            <span className="tabular-nums">
              Hissedilen {convertTemp(displayApparentC, unit)}°
            </span>
          </>
        )}
        {todayForecast && (
          <>
            <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
            <span className="tabular-nums">
              En düşük {convertTemp(todayForecast.tempMin, unit)}° · En yüksek{' '}
              {convertTemp(todayForecast.tempMax, unit)}°
            </span>
          </>
        )}
      </div>
      {forecastTimeLabel && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs animate-condition-settle">
          <span className="font-medium text-[var(--ink-accent)] tabular-nums">
            {forecastTimeLabel} tahmini
          </span>
          <button
            type="button"
            onClick={() => scrubStore.clear()}
            className="btn-almanac-ghost px-2 py-0.5 text-xs underline decoration-[var(--ink-sky)]/55 underline-offset-4"
          >
            Şimdi&apos;ye dön
          </button>
        </div>
      )}
    </div>
  );
});
