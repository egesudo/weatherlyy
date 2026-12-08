import { useMemo } from 'react';
import { calculateAstronomySummary } from '../services/astronomyCalculator';
import {
  compassDirection,
  formatSpeed,
  formatTimeShort,
  getSolarProgress,
  uvDescription,
  windNaturalLabel,
} from '../services/weatherApi';
import { WeatherInsightsReport } from '../services/weatherLogicEngine';
import { CurrentWeather, DailyForecast, TemperatureUnit } from '../types/weather';
import {
  WatercolorDetailSymbol,
  WatercolorLunarCanvas,
} from './WatercolorCanvasWidgets';
import { WindArrowPen } from './WatercolorWeatherGlyph';

interface AtmosphericNotesProps {
  current: CurrentWeather;
  today?: DailyForecast;
  unit: TemperatureUnit;
  insights?: WeatherInsightsReport | null;
  latitude: number;
  longitude: number;
  utcOffsetSeconds: number;
}

export function AtmosphericNotes({
  current,
  today,
  unit,
  insights,
  latitude,
  longitude,
  utcOffsetSeconds,
}: AtmosphericNotesProps) {
  const sunrise = today?.sunriseIso ?? null;
  const sunset = today?.sunsetIso ?? null;
  const solarProgress = sunrise && sunset ? getSolarProgress(sunrise, sunset, current.timeIso) : 0.5;

  const theta = Math.PI * (1 - solarProgress);
  const cx = 90 + 66 * Math.cos(theta);
  const cy = 58 - 44 * Math.sin(theta);

  const uvValue = today?.uvIndexMax ?? null;
  const dirLabel = compassDirection(current.windDirection);

  const precipNote =
    insights?.precipitation.detailCaption ??
    (current.rain !== null && current.rain > 0
      ? `Şu an yağmur ${current.rain.toFixed(1)} mm`
      : current.precipitation !== null && current.precipitation > 0
        ? `Yağış ${current.precipitation.toFixed(1)} mm`
        : 'Şu an kuru hava');

  const windNote =
    insights?.wind.detailCaption ??
    [
      windNaturalLabel(current.windSpeed),
      dirLabel,
      current.windGusts !== null ? `Hamle ${formatSpeed(current.windGusts, unit)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

  const uvNote =
    insights?.uv.recommendation ??
    (today?.precipitationSum !== null && today?.precipitationSum !== undefined
      ? `Günlük yağış ${today.precipitationSum.toFixed(1)} mm`
      : 'UV verisi yok');

  const astronomy = useMemo(
    () => calculateAstronomySummary(latitude, longitude, current.timeIso, utcOffsetSeconds),
    [latitude, longitude, current.timeIso, utcOffsetSeconds]
  );

  return (
    <section aria-labelledby="weather-details-heading" className="py-6 sm:py-9">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-6">
        <h2 id="weather-details-heading" className="font-editorial text-xl sm:text-2xl font-medium text-[#2F2721]">
          Hava Ayrıntıları
        </h2>
        <span className="text-xs text-[#6B5E52]">
          Nem, rüzgar, UV ve gün ışığı
        </span>
      </div>

      {/* Quiet unboxed 4-column desktop / 2-column mobile details band */}
      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 sm:gap-x-8 gap-y-6 sm:gap-y-7">
        {/* 1. Humidity & Precipitation distinction */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[#6B5E52]">
            <WatercolorDetailSymbol symbol="humidity" label="Nem" size={26} />
            <span>Nem</span>
          </dt>
          <dd className="mt-1.5 font-editorial text-2xl tabular-nums text-[#2F2721]">
            {current.humidity !== null ? `%${current.humidity}` : '—'}
          </dd>
          <p className="mt-1 text-xs tabular-nums text-[#5A4E43]">{precipNote}</p>
        </div>

        {/* 2. Wind Speed & Gust analysis */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[#6B5E52]">
            <WatercolorDetailSymbol symbol="wind" label="Rüzgar" size={26} />
            <span>Rüzgar Hızı</span>
          </dt>
          <dd className="mt-1.5 flex items-center gap-2 font-editorial text-2xl tabular-nums text-[#2F2721]">
            <span>{formatSpeed(current.windSpeed, unit)}</span>
            {current.windDirection !== null && (
              <WindArrowPen degrees={current.windDirection} className="h-4 w-4 text-[#4E748C]" />
            )}
          </dd>
          <p className="mt-1 text-xs text-[#5A4E43]">{windNote}</p>
        </div>

        {/* 3. UV Index & Exposure recommendation */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[#6B5E52]">
            <WatercolorDetailSymbol symbol="uv" label="UV İndeksi" size={26} />
            <span>UV İndeksi</span>
          </dt>
          <dd className="mt-1.5 font-editorial text-2xl tabular-nums text-[#2F2721]">
            {uvValue !== null ? Math.round(uvValue) : '—'}{' '}
            {uvValue !== null && (
              <span className="text-base font-almanac-sans font-normal text-[#5A4E43]">
                · {uvDescription(uvValue)}
              </span>
            )}
          </dd>
          <p className="mt-1 text-xs text-[#5A4E43]">{uvNote}</p>
        </div>

        {/* 4. Sunrise & Sunset */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[#6B5E52]">
            <WatercolorDetailSymbol
              symbol={current.isDay ? 'sunrise' : 'sunset'}
              label="Gün Doğumu ve Batımı"
              size={26}
            />
            <span>Gün Doğumu ve Batımı</span>
          </dt>
          {sunrise && sunset ? (
            <dd className="mt-1">
              <svg viewBox="0 0 180 68" className="h-12 w-36 overflow-visible" aria-hidden="true">
                <defs>
                  <linearGradient id="solar-band-wash" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#F2DF9F" stopOpacity="0.45" />
                    <stop offset="55%" stopColor="#FAF0C8" stopOpacity="0.52" />
                    <stop offset="100%" stopColor="#ECC9B9" stopOpacity="0.4" />
                  </linearGradient>
                </defs>
                <path d="M 24 58 A 66 44 0 0 1 156 58 Z" fill="url(#solar-band-wash)" />
                <line x1="10" y1="58" x2="170" y2="58" stroke="#6B5E52" strokeWidth="1" />
                <path
                  d="M 24 58 A 66 44 0 0 1 156 58"
                  fill="none"
                  stroke="#9C8269"
                  strokeWidth="1.2"
                  opacity="0.7"
                />
                {current.isDay ? (
                  <g>
                    <circle cx={cx} cy={cy} r="8" fill="#F2DF9F" opacity="0.78" />
                    <circle cx={cx} cy={cy} r="4" fill="#C47557" stroke="#2F2721" strokeWidth="1.1" />
                  </g>
                ) : (
                  <circle cx="156" cy="58" r="3.5" fill="#6E818F" stroke="#2F2721" strokeWidth="1" />
                )}
              </svg>
              <div className="flex items-center gap-3 text-xs tabular-nums text-[#5A4E43]">
                <span className="inline-flex items-center gap-1">
                  <WatercolorDetailSymbol symbol="sunrise" label="Gün doğumu" size={18} />
                  {formatTimeShort(sunrise)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <WatercolorDetailSymbol symbol="sunset" label="Gün batımı" size={18} />
                  {formatTimeShort(sunset)}
                </span>
              </div>
            </dd>
          ) : (
            <dd className="mt-1.5 text-sm text-[#5A4E43]">—</dd>
          )}
        </div>
      </dl>

      {/* Quiet Unboxed Lunar Phase & Twilight Band */}
      <div className="mt-8 pt-7">
        <div className="pencil-rule mb-6" />

        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
          <h3 className="font-editorial text-lg sm:text-xl font-medium text-[#2F2721]">
            Ay Evresi ve Alacakaranlık
          </h3>
          <span className="text-xs text-[#5A4E43]">
            Anlık gökyüzü: <span className="font-medium text-[#2F2721]">{astronomy.skyStage}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[1fr_1.45fr] gap-7 sm:gap-8 items-center">
          {/* Left: Hand-painted Canvas Watercolor Moon Orb + Lunar Readout */}
          <div className="flex items-center gap-4">
            <WatercolorLunarCanvas
              phaseFraction={astronomy.lunar.phaseFraction}
              phaseName={astronomy.lunar.phaseName}
              size={78}
            />
            <div>
              <p className="font-editorial text-xl text-[#2F2721]">
                {astronomy.lunar.phaseName}
              </p>
              <p className="mt-1 text-xs tabular-nums text-[#5A4E43]">
                %{astronomy.lunar.illuminationPct} aydınlık · {astronomy.lunar.isWaxing ? 'Büyüyen Ay' : 'Küçülen Ay'}
              </p>
              <p className="mt-0.5 text-xs tabular-nums text-[#6B5E52]">
                Ay döngüsü: {astronomy.lunar.ageDays.toFixed(1)} / 29.5 gün
              </p>
            </div>
          </div>

          {/* Right: Civil, Nautical & Astronomical Twilight Schedule */}
          <div>
            <div className="divide-y divide-[#D9CFC0]/50">
              {astronomy.twilights.map((tw) => (
                <div
                  key={tw.key}
                  className="flex items-center justify-between gap-4 py-2 text-sm"
                >
                  <div className="flex items-baseline gap-2">
                    <span className="font-medium text-[#2F2721]">{tw.label}</span>
                    <span className="text-xs tabular-nums text-[#6B5E52]">
                      ({tw.angleLabel})
                    </span>
                  </div>
                  {tw.statusNote ? (
                    <span className="text-xs italic text-[#6B5E52]">{tw.statusNote}</span>
                  ) : (
                    <div className="flex items-center gap-3 tabular-nums text-[#5A4E43]">
                      <span>
                        <span className="text-xs text-[#6B5E52] mr-1">Şafak</span>
                        {tw.dawnLabel}
                      </span>
                      <span aria-hidden="true" className="text-[#D9CFC0]">·</span>
                      <span>
                        <span className="text-xs text-[#6B5E52] mr-1">Günbatımı</span>
                        {tw.duskLabel}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Subtle twilight watercolor gradient ribbon */}
            <div
              aria-hidden="true"
              className="mt-3 h-1.5 w-full rounded-full opacity-75"
              style={{
                background:
                  'linear-gradient(90deg, #455866 0%, #8FAEC2 22%, #ECC9B9 44%, #FAF0C8 50%, #ECC9B9 56%, #8FAEC2 78%, #455866 100%)',
              }}
            />

            <p className="mt-2.5 text-xs tabular-nums text-[#6B5E52]">
              {astronomy.nextSeasonal.caption}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
