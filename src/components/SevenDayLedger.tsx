import { useEffect, useState } from 'react';
import {
  convertTemp,
  describeWeatherCode,
  formatSpeed,
  formatTimeShort,
  uvDescription,
} from '../services/weatherApi';
import { DailyForecast, TemperatureUnit } from '../types/weather';
import { WatercolorWeatherGlyph } from './WatercolorWeatherGlyph';

interface SevenDayLedgerProps {
  daily: DailyForecast[];
  unit: TemperatureUnit;
}

export function SevenDayLedger({ daily, unit }: SevenDayLedgerProps) {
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
    <section aria-labelledby="seven-day-heading" className="py-6 sm:py-9">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <h2 id="seven-day-heading" className="font-editorial text-xl sm:text-2xl font-medium text-[#2F2721]">
          7 Günlük Tahmin
        </h2>
        <span className="text-xs text-[#6B5E52]">
          Detaylar için bir güne dokunun
        </span>
      </div>

      <div className="divide-y divide-[#D9CFC0]/50">
        {daily.map((day) => {
          const isExpanded = expandedDate === day.dateIso;
          const desc = describeWeatherCode(day.weatherCode, true);
          const leftPct = ((day.tempMin - weekMin) / weekSpan) * 100;
          const widthPct = Math.max(((day.tempMax - day.tempMin) / weekSpan) * 100, 8);
          const showPrecip = day.precipitationProbMax !== null && day.precipitationProbMax >= 15;

          return (
            <div key={day.dateIso} className="py-1">
              <button
                type="button"
                onClick={() => setExpandedDate(isExpanded ? null : day.dateIso)}
                aria-expanded={isExpanded}
                className={`grid w-[calc(100%+1.25rem)] min-h-[52px] grid-cols-[72px_34px_1fr_auto] sm:grid-cols-[120px_40px_1fr_auto_220px] items-center gap-2 sm:gap-5 rounded-xl px-2.5 -mx-2.5 py-2 text-left transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#4E748C] ${
                  isExpanded ? 'bg-[#F5EFE3]/85' : 'hover:bg-[#F5EFE3]/45'
                }`}
              >
                {/* Day & date */}
                <div>
                  <span className="block text-sm font-medium text-[#2F2721]">
                    {day.dayShort}
                  </span>
                  <span className="block text-xs text-[#6B5E52]">
                    {day.dateLabel}
                  </span>
                </div>

                {/* Compact watercolor weather illustration */}
                <WatercolorWeatherGlyph
                  weatherCode={day.weatherCode}
                  isDay
                  windSpeed={day.windSpeedMax ?? 0}
                  size="sm"
                />

                {/* Condition + mobile precip cue */}
                <div className="min-w-0">
                  <span className="block truncate text-sm text-[#5A4E43]">
                    {desc.conditionTitle}
                  </span>
                  {showPrecip && (
                    <span className="block sm:hidden text-xs tabular-nums text-[#4E748C]">
                      %{day.precipitationProbMax} yağış
                    </span>
                  )}
                </div>

                {/* Desktop precipitation probability column */}
                <div className="hidden sm:flex justify-end w-20 text-xs tabular-nums text-[#4E748C]">
                  {showPrecip ? `%${day.precipitationProbMax} yağış` : ''}
                </div>

                {/* Low - Watercolor Range Wash - High */}
                <div className="flex items-center justify-end gap-2 sm:gap-3">
                  <span className="w-7 sm:w-8 text-right font-editorial text-base tabular-nums text-[#6B5E52]">
                    {convertTemp(day.tempMin, unit)}°
                  </span>

                  <div className="relative h-2 w-12 sm:w-28 rounded-full bg-[#EFE6D5]/80 overflow-hidden">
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

                  <span className="w-7 sm:w-8 text-right font-editorial text-base font-medium tabular-nums text-[#2F2721]">
                    {convertTemp(day.tempMax, unit)}°
                  </span>
                </div>
              </button>

              {isExpanded && (
                <div className="mt-1 mb-2.5 px-2.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-[#5A4E43]">
                  <div>
                    <span className="block text-[#6B5E52]">Durum</span>
                    <span className="font-medium text-[#2F2721]">{desc.conditionTitle}</span>
                  </div>
                  <div>
                    <span className="block text-[#6B5E52]">Yağış</span>
                    <span className="tabular-nums font-medium text-[#2F2721]">
                      {day.precipitationProbMax !== null ? `%${day.precipitationProbMax}` : '—'}
                      {day.precipitationSum !== null ? ` · ${day.precipitationSum.toFixed(1)} mm` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[#6B5E52]">Rüzgar ve UV</span>
                    <span className="tabular-nums font-medium text-[#2F2721]">
                      {formatSpeed(day.windSpeedMax, unit)} · UV{' '}
                      {day.uvIndexMax !== null
                        ? `${Math.round(day.uvIndexMax)} (${uvDescription(day.uvIndexMax)})`
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[#6B5E52]">Gün Doğumu ve Batımı</span>
                    <span className="tabular-nums font-medium text-[#2F2721]">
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
}
