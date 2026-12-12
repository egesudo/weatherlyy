import { memo, useMemo } from 'react';
import { calculateAstronomySummary } from '../services/astronomyCalculator';
import {
  compassDirection,
  europeanAqiLabel,
  formatSpeed,
  formatTimeShort,
  formatUpdatedTime,
  getSolarProgress,
  uvDescription,
  windNaturalLabel,
} from '../services/weatherApi';
import { WeatherInsightsReport } from '../services/weatherLogicEngine';
import {
  AirQualitySummary,
  CurrentWeather,
  DailyForecast,
  TemperatureUnit,
  TimeOfDayTone,
  WeatherVerificationReport,
} from '../types/weather';
import { SourceIntegrityCard } from './SourceIntegrityCard';
import {
  WatercolorDetailSymbol,
  WatercolorLunarCanvas,
} from './WatercolorCanvasWidgets';
import { WindArrowPen } from './WatercolorWeatherGlyph';

interface AtmosphericNotesProps {
  current: CurrentWeather;
  today?: DailyForecast;
  airQuality?: AirQualitySummary | null;
  unit: TemperatureUnit;
  insights?: WeatherInsightsReport | null;
  paperTone?: TimeOfDayTone;
  latitude: number;
  longitude: number;
  utcOffsetSeconds: number;
  sourceName?: string;
  fetchedAtMs?: number;
  isStale?: boolean;
  gpsAccuracyMeters?: number | null;
  gpsTimestampMs?: number | null;
  verificationReport?: WeatherVerificationReport | null;
  verifying?: boolean;
  onOpenInspector?: () => void;
  onReverify?: () => void;
}

export const AtmosphericNotes = memo(function AtmosphericNotes({
  current,
  today,
  airQuality = null,
  unit,
  insights,
  paperTone = 'day',
  latitude,
  longitude,
  utcOffsetSeconds,
  sourceName = 'Open-Meteo',
  fetchedAtMs,
  isStale = false,
  gpsAccuracyMeters = null,
  gpsTimestampMs = null,
  verificationReport = null,
  verifying = false,
  onOpenInspector,
  onReverify,
}: AtmosphericNotesProps) {
  const sunrise = today?.sunriseIso ?? null;
  const sunset = today?.sunsetIso ?? null;
  const solarProgress = sunrise && sunset ? getSolarProgress(sunrise, sunset, current.timeIso) : 0.5;

  const theta = Math.PI * (1 - solarProgress);
  const cx = 90 + 66 * Math.cos(theta);
  const cy = 58 - 44 * Math.sin(theta);

  const uvValue = today?.uvIndexMax ?? null;
  const dirLabel = compassDirection(current.windDirection);

  const humidityCaption =
    current.humidity === null
      ? 'Nem verisi yok'
      : current.humidity >= 80
        ? 'Oldukça nemli hava'
        : current.humidity >= 60
          ? 'Belirgin nem hissi'
          : current.humidity <= 30
            ? 'Kuru hava'
            : 'Dengeli bağıl nem';

  const precipProb = insights?.precipitation.dailyMaxProbPct ?? today?.precipitationProbMax ?? null;
  const precipSumMm = insights?.precipitation.dailyExpectedSumMm ?? today?.precipitationSum ?? null;
  const currentWetMm =
    current.rain ?? current.snowfall ?? current.showers ?? current.precipitation ?? null;

  const precipHeadline =
    precipProb !== null
      ? `%${Math.round(precipProb)}`
      : currentWetMm !== null && currentWetMm > 0
        ? `${currentWetMm.toFixed(1)} mm`
        : '%0';

  const precipCaption =
    insights?.precipitation.detailCaption ??
    (precipSumMm !== null && precipSumMm > 0
      ? `Beklenen toplam ${precipSumMm.toFixed(1)} mm`
      : currentWetMm !== null && currentWetMm > 0
        ? `Anlık ölçüm ${currentWetMm.toFixed(1)} mm`
        : 'Yağış beklenmiyor');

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
    (uvValue !== null ? `Günlük UV düzeyi: ${uvDescription(uvValue)}` : 'UV verisi yok');

  const aqiValue = airQuality?.europeanAqi ?? null;
  const aqiLabel = airQuality?.categoryLabel ?? europeanAqiLabel(aqiValue);
  const pmParts = [
    airQuality?.pm25 !== null && airQuality?.pm25 !== undefined
      ? `PM2.5 ${airQuality.pm25.toFixed(1)}`
      : null,
    airQuality?.pm10 !== null && airQuality?.pm10 !== undefined
      ? `PM10 ${airQuality.pm10.toFixed(1)}`
      : null,
  ].filter(Boolean);

  const astronomy = useMemo(
    () => calculateAstronomySummary(latitude, longitude, current.timeIso, utcOffsetSeconds),
    [latitude, longitude, current.timeIso, utcOffsetSeconds]
  );

  const telemetryParts = useMemo(() => {
    const parts: string[] = [];
    if (current.cloudCover !== null) {
      parts.push(`Bulutluluk %${Math.round(current.cloudCover)}`);
    }
    if (current.pressureMsl !== null) {
      parts.push(`Basınç ${Math.round(current.pressureMsl)} hPa`);
    }
    if (gpsAccuracyMeters !== null) {
      parts.push(
        `GPS doğruluğu ±${gpsAccuracyMeters} m${gpsAccuracyMeters > 1000 ? ' (yaklaşık)' : ''}`
      );
    }
    if (gpsTimestampMs !== null) {
      parts.push(`Konum ${formatUpdatedTime(gpsTimestampMs)}`);
    }
    if (fetchedAtMs) {
      parts.push(`Hava verisi ${formatUpdatedTime(fetchedAtMs)}`);
    }
    parts.push(`Kaynak: ${sourceName}`);
    parts.push(`Durum: ${isStale ? 'Güncel değil' : 'Güncel'}`);
    return parts;
  }, [
    current.cloudCover,
    current.pressureMsl,
    gpsAccuracyMeters,
    gpsTimestampMs,
    fetchedAtMs,
    sourceName,
    isStale,
  ]);

  return (
    <section
      id="section-details"
      aria-labelledby="weather-details-heading"
      className="py-6 sm:py-9 scroll-mt-16 md:scroll-mt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-6">
        <h2
          id="weather-details-heading"
          className="font-editorial text-xl sm:text-2xl font-medium text-[var(--ink-umber)]"
        >
          Hava Ayrıntıları
        </h2>
        <span className="text-xs text-[var(--ink-pencil)]">
          Nem, yağış, rüzgar, UV, hava kalitesi ve gün ışığı
        </span>
      </div>

      {/* Quiet unboxed 3-column desktop / 2-column mobile details band */}
      <dl className="grid grid-cols-2 lg:grid-cols-3 gap-x-6 sm:gap-x-8 gap-y-6 sm:gap-y-7">
        {/* 1. Humidity */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[var(--ink-pencil)]">
            <WatercolorDetailSymbol symbol="humidity" label="Nem" size={26} paperTone={paperTone} />
            <span>Nem</span>
          </dt>
          <dd className="mt-1.5 font-editorial text-2xl tabular-nums text-[var(--ink-umber)]">
            {current.humidity !== null ? `%${current.humidity}` : '—'}
          </dd>
          <p className="mt-1 text-xs text-[var(--ink-walnut)]">{humidityCaption}</p>
        </div>

        {/* 2. Dedicated Precipitation Card */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[var(--ink-pencil)]">
            <WatercolorDetailSymbol symbol="precip" label="Yağış" size={26} paperTone={paperTone} />
            <span>Yağış</span>
          </dt>
          <dd className="mt-1.5 font-editorial text-2xl tabular-nums text-[var(--ink-umber)]">
            {precipHeadline}
            {precipSumMm !== null && precipSumMm > 0 && (
              <span className="ml-1.5 text-base font-almanac-sans font-normal text-[var(--ink-walnut)]">
                · {precipSumMm.toFixed(1)} mm
              </span>
            )}
          </dd>
          <p className="mt-1 text-xs tabular-nums text-[var(--ink-walnut)]">{precipCaption}</p>
        </div>

        {/* 3. Wind Speed & Gust analysis */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[var(--ink-pencil)]">
            <WatercolorDetailSymbol symbol="wind" label="Rüzgar" size={26} paperTone={paperTone} />
            <span>Rüzgar Hızı</span>
          </dt>
          <dd className="mt-1.5 flex items-center gap-2 font-editorial text-2xl tabular-nums text-[var(--ink-umber)]">
            <span>{formatSpeed(current.windSpeed, unit)}</span>
            {current.windDirection !== null && (
              <WindArrowPen degrees={current.windDirection} className="h-4 w-4 text-[var(--ink-sky)]" />
            )}
          </dd>
          <p className="mt-1 text-xs text-[var(--ink-walnut)]">{windNote}</p>
        </div>

        {/* 4. UV Index & Exposure recommendation */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[var(--ink-pencil)]">
            <WatercolorDetailSymbol symbol="uv" label="UV İndeksi" size={26} paperTone={paperTone} />
            <span>UV İndeksi</span>
          </dt>
          <dd className="mt-1.5 font-editorial text-2xl tabular-nums text-[var(--ink-umber)]">
            {uvValue !== null ? Math.round(uvValue) : '—'}{' '}
            {uvValue !== null && (
              <span className="text-base font-almanac-sans font-normal text-[var(--ink-walnut)]">
                · {uvDescription(uvValue)}
              </span>
            )}
          </dd>
          <p className="mt-1 text-xs text-[var(--ink-walnut)]">{uvNote}</p>
        </div>

        {/* 5. European Air Quality Index (0-100+) with PM2.5 & PM10 */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[var(--ink-pencil)]">
            <WatercolorDetailSymbol symbol="aqi" label="Hava Kalitesi" size={26} paperTone={paperTone} />
            <span>Hava Kalitesi (EAQI)</span>
          </dt>
          <dd className="mt-1.5 font-editorial text-2xl tabular-nums text-[var(--ink-umber)]">
            {aqiValue !== null ? Math.round(aqiValue) : '—'}{' '}
            <span className="text-base font-almanac-sans font-normal text-[var(--ink-walnut)]">
              · {aqiLabel}
            </span>
          </dd>
          <p className="mt-1 text-xs tabular-nums text-[var(--ink-walnut)]">
            {pmParts.length > 0 ? `${pmParts.join(' · ')} µg/m³` : 'Partikül ölçümü bekleniyor'}
          </p>
        </div>

        {/* 6. Sunrise & Sunset */}
        <div>
          <dt className="flex items-center gap-2 text-xs text-[var(--ink-pencil)]">
            <WatercolorDetailSymbol
              symbol={current.isDay ? 'sunrise' : 'sunset'}
              label="Gün Doğumu ve Batımı"
              size={26}
              paperTone={paperTone}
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
                <line x1="10" y1="58" x2="170" y2="58" stroke="var(--ink-pencil)" strokeWidth="1" />
                <path
                  d="M 24 58 A 66 44 0 0 1 156 58"
                  fill="none"
                  stroke="var(--earth-mid)"
                  strokeWidth="1.2"
                  opacity="0.7"
                />
                {current.isDay ? (
                  <g>
                    <circle cx={cx} cy={cy} r="8" fill="#F2DF9F" opacity="0.78" />
                    <circle cx={cx} cy={cy} r="4" fill="#C47557" stroke="var(--ink-umber)" strokeWidth="1.1" />
                  </g>
                ) : (
                  <circle cx="156" cy="58" r="3.5" fill="#8FAEC2" stroke="var(--ink-umber)" strokeWidth="1" />
                )}
              </svg>
              <div className="flex items-center gap-3 text-xs tabular-nums text-[var(--ink-walnut)]">
                <span className="inline-flex items-center gap-1">
                  <WatercolorDetailSymbol symbol="sunrise" label="Gün doğumu" size={18} paperTone={paperTone} />
                  {formatTimeShort(sunrise)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <WatercolorDetailSymbol symbol="sunset" label="Gün batımı" size={18} paperTone={paperTone} />
                  {formatTimeShort(sunset)}
                </span>
              </div>
            </dd>
          ) : (
            <dd className="mt-1.5 text-sm text-[var(--ink-walnut)]">—</dd>
          )}
        </div>
      </dl>

      {insights?.actionGuidance && (
        <div
          aria-label="Konuma özel günlük aksiyon önerileri"
          className="mt-7 pt-5 border-t border-[var(--rule-pencil)]/50"
        >
          <p className="text-xs font-medium text-[var(--ink-umber)]">
            {insights.actionGuidance.locationActionSummary}
          </p>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-3 text-xs">
            <div>
              <span className="font-medium text-[var(--ink-walnut)]">Yağış &amp; Korunma</span>
              <p className="mt-0.5 leading-relaxed text-[var(--ink-pencil)]">
                {insights.actionGuidance.precipitationTip}
              </p>
            </div>
            <div>
              <span className="font-medium text-[var(--ink-walnut)]">Rüzgar &amp; Dış Mekan</span>
              <p className="mt-0.5 leading-relaxed text-[var(--ink-pencil)]">
                {insights.actionGuidance.windOutdoorTip}
              </p>
            </div>
            <div>
              <span className="font-medium text-[var(--ink-walnut)]">Giyim Önerisi</span>
              <p className="mt-0.5 leading-relaxed text-[var(--ink-pencil)]">
                {insights.actionGuidance.clothingTip}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Unboxed atmosphere, GPS accuracy & freshness provenance strip */}
      <div className="mt-6 pt-4 border-t border-[var(--rule-pencil)]/50 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums text-[var(--ink-pencil)]">
        {telemetryParts.map((part, idx) => (
          <span key={`${part}-${idx}`} className="inline-flex items-center gap-2">
            {idx > 0 && <span aria-hidden="true">·</span>}
            <span>{part}</span>
          </span>
        ))}
      </div>

      {verificationReport && onOpenInspector && onReverify && (
        <SourceIntegrityCard
          report={verificationReport}
          unit={unit}
          verifying={verifying}
          onOpenInspector={onOpenInspector}
          onReverify={onReverify}
        />
      )}

      {/* Quiet Unboxed Lunar Phase & Twilight Band */}
      <div className="mt-8 pt-7">
        <div className="pencil-rule mb-6" />

        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
          <h3 className="font-editorial text-lg sm:text-xl font-medium text-[var(--ink-umber)]">
            Ay Evresi ve Alacakaranlık
          </h3>
          <span className="text-xs text-[var(--ink-walnut)]">
            Anlık gökyüzü: <span className="font-medium text-[var(--ink-umber)]">{astronomy.skyStage}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[1fr_1.45fr] gap-7 sm:gap-8 items-center">
          {/* Left: Hand-painted Canvas Watercolor Moon Orb + Lunar Readout */}
          <div className="flex items-center gap-4">
            <WatercolorLunarCanvas
              phaseFraction={astronomy.lunar.phaseFraction}
              phaseName={astronomy.lunar.phaseName}
              paperTone={paperTone}
              size={78}
            />
            <div>
              <p className="font-editorial text-xl text-[var(--ink-umber)]">
                {astronomy.lunar.phaseName}
              </p>
              <p className="mt-1 text-xs tabular-nums text-[var(--ink-walnut)]">
                %{astronomy.lunar.illuminationPct} aydınlık · {astronomy.lunar.isWaxing ? 'Büyüyen Ay' : 'Küçülen Ay'}
              </p>
              <p className="mt-0.5 text-xs tabular-nums text-[var(--ink-pencil)]">
                Ay döngüsü: {astronomy.lunar.ageDays.toFixed(1)} / 29.5 gün
              </p>
            </div>
          </div>

          {/* Right: Civil, Nautical & Astronomical Twilight Schedule */}
          <div>
            <div className="divide-y divide-[var(--rule-pencil)]/50">
              {astronomy.twilights.map((tw) => (
                <div
                  key={tw.key}
                  className="flex items-center justify-between gap-4 py-2 text-sm"
                >
                  <div className="flex items-baseline gap-2">
                    <span className="font-medium text-[var(--ink-umber)]">{tw.label}</span>
                    <span className="text-xs tabular-nums text-[var(--ink-pencil)]">
                      ({tw.angleLabel})
                    </span>
                  </div>
                  {tw.statusNote ? (
                    <span className="text-xs italic text-[var(--ink-pencil)]">{tw.statusNote}</span>
                  ) : (
                    <div className="flex items-center gap-3 tabular-nums text-[var(--ink-walnut)]">
                      <span>
                        <span className="text-xs text-[var(--ink-pencil)] mr-1">Şafak</span>
                        {tw.dawnLabel}
                      </span>
                      <span aria-hidden="true" className="text-[var(--rule-pencil)]">·</span>
                      <span>
                        <span className="text-xs text-[var(--ink-pencil)] mr-1">Günbatımı</span>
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

            <p className="mt-2.5 text-xs tabular-nums text-[var(--ink-pencil)]">
              {astronomy.nextSeasonal.caption}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
});
