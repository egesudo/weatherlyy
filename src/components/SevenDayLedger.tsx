import { memo, useEffect, useState } from 'react';
import {
  convertTemp,
  formatSpeed,
  formatTimeShort,
  uvDescription,
} from '../services/weatherApi';
import { describeDailySky } from '../services/weatherLogicEngine';
import { DailyForecast, TemperatureUnit, TimeOfDayTone } from '../types/weather';
import { WatercolorWeatherGlyph } from './WatercolorWeatherGlyph';

interface SevenDayLedgerProps {
  daily: DailyForecast[];
  unit: TemperatureUnit;
  paperTone?: TimeOfDayTone;
}

export const SevenDayLedger = memo(function SevenDayLedger({ daily, unit, paperTone = 'day' }: SevenDayLedgerProps) {
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const firstDayKey = daily.map((d) => d.dateIso).join(',');

  useEffect(() => {
    setExpandedDate(null);
  }, [firstDayKey]);

  if (daily.length === 0) return null;

  const weekMin = Math.min(...daily.map((d) => d.tempMin));
  const weekMax = Math.max(...daily.map((d) => d.tempMax));
  const weekSpan = Math.max(weekMax - weekMin, 1);

  return (
    <section
      id="section-daily"
      aria-labelledby="seven-day-heading"
      className="py-6 sm:py-9 scroll-mt-16 md:scroll-mt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <h2
          id="seven-day-heading"
          className="font-editorial text-xl sm:text-2xl font-medium text-[var(--ink-umber)]"
        >
          7 Günlük Tahmin
        </h2>
        <span className="text-xs text-[var(--ink-pencil)]">
          Detaylar için bir güne dokunun
        </span>
      </div>

      <div className="divide-y divide-[var(--rule-pencil)]/50">
        {daily.map((day, idx) => {
          const isExpanded = expandedDate === day.dateIso;
          const dailyDesc = describeDailySky(day, paperTone);
          const leftPct = ((day.tempMin - weekMin) / weekSpan) * 100;
          const widthPct = Math.max(((day.tempMax - day.tempMin) / weekSpan) * 100, 8);
          const showPrecip = day.precipitationProbMax !== null && day.precipitationProbMax >= 15;

          return (
            <div key={day.dateIso} className="py-1">
              <button
                type="button"
                onClick={() => setExpandedDate(isExpanded ? null : day.dateIso)}
                aria-expanded={isExpanded}
                className={`grid w-[calc(100%+1.25rem)] min-h-[54px] grid-cols-[54px_46px_1fr_auto] sm:grid-cols-[120px_50px_1fr_auto_220px] items-center gap-2 sm:gap-4 rounded-[var(--radius-control)] px-2.5 -mx-2.5 py-2 text-left transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--ink-sky)] ${
                  isExpanded ? 'bg-[var(--paper-wash)]/85' : 'hover:bg-[var(--paper-wash)]/45'
                }`}
              >
                {/* Day (& date on sm+) */}
                <div>
                  <span className="block text-sm font-medium text-[var(--ink-umber)]">
                    {day.dayShort}
                  </span>
                  <span className="hidden sm:block text-xs text-[var(--ink-pencil)]">
                    {day.dateLabel}
                  </span>
                </div>

                {/* 44px Supersampled watercolor weather icon driven by daily precip sum + code */}
                <WatercolorWeatherGlyph
                  weatherCode={day.weatherCode}
                  isDay
                  windSpeed={day.windSpeedMax ?? 0}
                  paperTone={paperTone}
                  scene={dailyDesc.sceneParams}
                  label={dailyDesc.label}
                  size="sm"
                  priority={idx < 3 ? 'visible' : 'near'}
                />

                {/* Daily condition label with mm total underneath (plus mobile rain% when dry) */}
                <div className="min-w-0">
                  <span className="block truncate text-xs sm:text-sm text-[var(--ink-walnut)]">
                    {dailyDesc.label}
                  </span>
                  {dailyDesc.precipMmText ? (
                    <span className="block text-[11px] tabular-nums text-[var(--ink-sky)]">
                      {dailyDesc.precipMmText}
                      {showPrecip ? ` · %${day.precipitationProbMax}` : ''}
                    </span>
                  ) : showPrecip ? (
                    <span className="block sm:hidden text-[11px] tabular-nums text-[var(--ink-sky)]">
                      %{day.precipitationProbMax}
                    </span>
                  ) : null}
                </div>

                {/* Desktop precipitation probability column */}
                <div className="hidden sm:flex justify-end w-20 text-xs tabular-nums text-[var(--ink-sky)]">
                  {showPrecip ? `%${day.precipitationProbMax} yağış` : ''}
                </div>

                {/* Low - Watercolor Range Wash - High */}
                <div className="flex items-center justify-end gap-1.5 sm:gap-3">
                  <span className="w-7 sm:w-8 text-right font-editorial text-base tabular-nums text-[var(--ink-pencil)]">
                    {convertTemp(day.tempMin, unit)}°
                  </span>

                  <div className="relative h-2 w-14 sm:w-28 rounded-full bg-[var(--paper-parchment)]/80 overflow-hidden">
                    <div
                      className="absolute inset-y-0 rounded-full opacity-85"
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        background:
                          'linear-gradient(90deg, #8FAEC2 0%, #F2DF9F 50%, #C47557 100%)',
                      }}
                    />
                  </div>

                  <span className="w-7 sm:w-8 text-right font-editorial text-base font-medium tabular-nums text-[var(--ink-umber)]">
                    {convertTemp(day.tempMax, unit)}°
                  </span>
                </div>
              </button>

              {isExpanded && (
                <div className="mt-1 mb-2.5 px-2.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-[var(--ink-walnut)]">
                  <div>
                    <span className="block text-[var(--ink-pencil)]">Durum</span>
                    <span className="font-medium text-[var(--ink-umber)]">{dailyDesc.label}</span>
                  </div>
                  <div>
                    <span className="block text-[var(--ink-pencil)]">Yağış</span>
                    <span className="tabular-nums font-medium text-[var(--ink-umber)]">
                      {day.precipitationProbMax !== null ? `%${day.precipitationProbMax}` : '—'}
                      {day.precipitationSum !== null ? ` · ${day.precipitationSum.toFixed(1)} mm` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--ink-pencil)]">Rüzgar ve UV</span>
                    <span className="tabular-nums font-medium text-[var(--ink-umber)]">
                      {formatSpeed(day.windSpeedMax, unit)} · UV{' '}
                      {day.uvIndexMax !== null
                        ? `${Math.round(day.uvIndexMax)} (${uvDescription(day.uvIndexMax)})`
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--ink-pencil)]">Gün Doğumu ve Batımı</span>
                    <span className="tabular-nums font-medium text-[var(--ink-umber)]">
                      {formatTimeShort(day.sunriseIso)} – {formatTimeShort(day.sunsetIso)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
});
