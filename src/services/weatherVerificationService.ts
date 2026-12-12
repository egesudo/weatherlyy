import {
  DiscrepancyNotice,
  GeolocationStatusState,
  LocationSourceKind,
  ModelObservation,
  PhysicalInvariantCheck,
  VerificationVerdict,
  WeatherBundle,
  WeatherVerificationReport,
} from '../types/weather';
import { haversineDistanceMeters, logDiagnostic } from './geolocationService';
import { CACHE_FRESH_MS } from './weatherApi';

const CROSS_MODEL_TIMEOUT_MS = 7000;
const GRID_OFFSET_WARN_KM = 15;
const GRID_OFFSET_FAIL_KM = 40;
const MODEL_TEMP_SPREAD_WARN_C = 2.5;
const MODEL_TEMP_SPREAD_HIGH_C = 4.0;
const MODEL_WIND_SPREAD_WARN_KMH = 18;

interface CachedModelPair {
  key: string;
  fetchedAtMs: number;
  models: ModelObservation[];
}

const crossModelMemoryCache = new Map<string, CachedModelPair>();
const inFlightCrossModelRequests = new Map<string, Promise<ModelObservation[]>>();

export function resetCrossModelCacheForTests(): void {
  crossModelMemoryCache.clear();
  inFlightCrossModelRequests.clear();
}

function finiteOrNull(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

async function fetchSingleModelSnapshot(
  modelId: 'ecmwf_ifs025' | 'icon_seamless',
  modelLabel: string,
  authority: string,
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
  deps?: { fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<ModelObservation> {
  if (typeof navigator !== 'undefined' && !navigator.onLine && !deps?.fetchImpl) {
    return {
      modelId,
      modelLabel,
      authority,
      status: 'offline',
      latencyMs: null,
      temperatureC: null,
      apparentTempC: null,
      windSpeedKmh: null,
      cloudCoverPct: null,
      precipitationMm: null,
      pressureHpa: null,
      weatherCode: null,
      gridLatitude: null,
      gridLongitude: null,
      timeIso: null,
      errorReason: 'Çevrimdışı olduğu için model doğrulaması yapılamadı.',
    };
  }

  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: [
      'temperature_2m',
      'apparent_temperature',
      'precipitation',
      'weather_code',
      'cloud_cover',
      'pressure_msl',
      'wind_speed_10m',
    ].join(','),
    models: modelId,
    timezone: 'auto',
    temperature_unit: 'celsius',
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
  });

  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timeoutMs = deps?.timeoutMs ?? CROSS_MODEL_TIMEOUT_MS;
  const fetchFn = deps?.fetchImpl ?? fetch;
  let timedOut = false;
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const startedAt = Date.now();
  try {
    const res = await fetchFn(url, { signal: controller.signal });
    globalThis.clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);

    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (!res.ok) {
      return {
        modelId,
        modelLabel,
        authority,
        status: 'error',
        latencyMs,
        temperatureC: null,
        apparentTempC: null,
        windSpeedKmh: null,
        cloudCoverPct: null,
        precipitationMm: null,
        pressureHpa: null,
        weatherCode: null,
        gridLatitude: null,
        gridLongitude: null,
        timeIso: null,
        errorReason: `HTTP ${res.status} yanıtı alındı.`,
      };
    }

    const json = (await res.json()) as Record<string, unknown>;
    const cur = json?.current as Record<string, unknown> | undefined;
    if (!cur || typeof cur !== 'object') {
      return {
        modelId,
        modelLabel,
        authority,
        status: 'error',
        latencyMs,
        temperatureC: null,
        apparentTempC: null,
        windSpeedKmh: null,
        cloudCoverPct: null,
        precipitationMm: null,
        pressureHpa: null,
        weatherCode: null,
        gridLatitude: finiteOrNull(json?.latitude),
        gridLongitude: finiteOrNull(json?.longitude),
        timeIso: null,
        errorReason: 'Model yanıtında anlık gözlem nesnesi bulunamadı.',
      };
    }

    const temperatureC = finiteOrNull(cur.temperature_2m);
    const windSpeedKmh = finiteOrNull(cur.wind_speed_10m);
    if (temperatureC === null) {
      return {
        modelId,
        modelLabel,
        authority,
        status: 'partial',
        latencyMs,
        temperatureC: null,
        apparentTempC: finiteOrNull(cur.apparent_temperature),
        windSpeedKmh,
        cloudCoverPct: finiteOrNull(cur.cloud_cover),
        precipitationMm: finiteOrNull(cur.precipitation),
        pressureHpa: finiteOrNull(cur.pressure_msl),
        weatherCode: finiteOrNull(cur.weather_code),
        gridLatitude: finiteOrNull(json.latitude),
        gridLongitude: finiteOrNull(json.longitude),
        timeIso: typeof cur.time === 'string' ? cur.time : null,
        errorReason: 'Sıcaklık alanı bu model ızgarasında boş döndü.',
      };
    }

    return {
      modelId,
      modelLabel,
      authority,
      status: 'ok',
      latencyMs,
      temperatureC,
      apparentTempC: finiteOrNull(cur.apparent_temperature),
      windSpeedKmh,
      cloudCoverPct: finiteOrNull(cur.cloud_cover),
      precipitationMm: finiteOrNull(cur.precipitation),
      pressureHpa: finiteOrNull(cur.pressure_msl),
      weatherCode: finiteOrNull(cur.weather_code),
      gridLatitude: finiteOrNull(json.latitude),
      gridLongitude: finiteOrNull(json.longitude),
      timeIso: typeof cur.time === 'string' ? cur.time : null,
    };
  } catch (err) {
    globalThis.clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return {
      modelId,
      modelLabel,
      authority,
      status: 'error',
      latencyMs: Math.max(1, Date.now() - startedAt),
      temperatureC: null,
      apparentTempC: null,
      windSpeedKmh: null,
      cloudCoverPct: null,
      precipitationMm: null,
      pressureHpa: null,
      weatherCode: null,
      gridLatitude: null,
      gridLongitude: null,
      timeIso: null,
      errorReason: timedOut
        ? '7 sn zaman aşımı'
        : err instanceof Error
          ? err.message
          : 'Bağlantı hatası',
    };
  }
}

export async function fetchCrossModelObservations(
  latitude: number,
  longitude: number,
  options?: {
    signal?: AbortSignal;
    forceRefresh?: boolean;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  }
): Promise<ModelObservation[]> {
  const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
  const cached = crossModelMemoryCache.get(key);
  if (
    !options?.forceRefresh &&
    !options?.fetchImpl &&
    cached &&
    Date.now() - cached.fetchedAtMs < CACHE_FRESH_MS
  ) {
    return cached.models;
  }

  const canDedupe = !options?.forceRefresh && !options?.signal;
  const inFlight = canDedupe ? inFlightCrossModelRequests.get(key) : undefined;
  if (inFlight) {
    return inFlight;
  }

  const deps =
    options?.fetchImpl || options?.timeoutMs
      ? { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs }
      : undefined;

  const task = (async () => {
    const [ecmwf, dwd] = await Promise.all([
      fetchSingleModelSnapshot(
        'ecmwf_ifs025',
        'ECMWF IFS (0.25°)',
        'Avrupa Orta Vadeli Hava Tahminleri Merkezi',
        latitude,
        longitude,
        options?.signal,
        deps
      ),
      fetchSingleModelSnapshot(
        'icon_seamless',
        'DWD ICON Seamless',
        'Alman Meteoroloji Servisi (DWD)',
        latitude,
        longitude,
        options?.signal,
        deps
      ),
    ]);

    const models = [ecmwf, dwd];
    if ((ecmwf.status === 'ok' || dwd.status === 'ok') && !options?.fetchImpl) {
      crossModelMemoryCache.set(key, {
        key,
        fetchedAtMs: Date.now(),
        models,
      });
    }

    logDiagnostic(
      'weather',
      ecmwf.status === 'ok' && dwd.status === 'ok' ? 'info' : 'warn',
      `Çapraz model doğrulaması: ECMWF (${ecmwf.status}${ecmwf.temperatureC !== null ? ` ${ecmwf.temperatureC}°` : ''}), DWD ICON (${dwd.status}${dwd.temperatureC !== null ? ` ${dwd.temperatureC}°` : ''})`
    );

    return models;
  })();

  if (canDedupe) {
    inFlightCrossModelRequests.set(key, task);
  }
  try {
    return await task;
  } finally {
    if (canDedupe && inFlightCrossModelRequests.get(key) === task) {
      inFlightCrossModelRequests.delete(key);
    }
  }
}

export interface AuditContext {
  geoState: GeolocationStatusState;
  isGeolocated: boolean;
  locationSource?: LocationSourceKind;
  accuracyMeters: number | null;
  gpsTimestampMs: number | null;
  isSecureContext: boolean;
  isEmbedded: boolean;
  watchingGps: boolean;
  isOffline: boolean;
  isCrossChecking?: boolean;
  nowMs?: number;
}

export function buildPrimaryModelObservation(bundle: WeatherBundle): ModelObservation {
  const modelMeta =
    bundle.source === 'wttr.in'
      ? {
          modelId: 'wttr_in' as const,
          modelLabel: 'wttr.in (Yedek Akış)',
          authority: 'wttr.in İkincil Ücretsiz Akış',
        }
      : bundle.source === 'Open-Meteo ECMWF'
        ? {
            modelId: 'ecmwf_ifs025' as const,
            modelLabel: 'Open-Meteo ECMWF (0.25°)',
            authority: 'Open-Meteo ECMWF Yedek Akış',
          }
        : {
            modelId: 'open_meteo_best' as const,
            modelLabel: 'Open-Meteo Best Match',
            authority: 'Open-Meteo Birincil Akış',
          };

  return {
    modelId: modelMeta.modelId,
    modelLabel: modelMeta.modelLabel,
    authority: modelMeta.authority,
    status: 'ok',
    latencyMs: bundle.transferLatencyMs ?? null,
    temperatureC: bundle.current.temperature,
    apparentTempC: bundle.current.apparentTemperature,
    windSpeedKmh: bundle.current.windSpeed,
    cloudCoverPct: bundle.current.cloudCover,
    precipitationMm: bundle.current.precipitation,
    pressureHpa: bundle.current.pressureMsl,
    weatherCode: bundle.current.weatherCode,
    gridLatitude: bundle.providerLatitude,
    gridLongitude: bundle.providerLongitude,
    timeIso: bundle.current.timeIso,
  };
}

/**
 * Pure deterministic verification & invariant auditing engine.
 * Combines GPS lock integrity, HTTP grid alignment, physical bounds, and ECMWF/DWD consensus.
 */
export function auditWeatherBundle(
  bundle: WeatherBundle,
  secondaryModels: ModelObservation[],
  context: AuditContext
): WeatherVerificationReport {
  const nowMs = context.nowMs ?? Date.now();
  const primaryModel = buildPrimaryModelObservation(bundle);
  const allModels = [primaryModel, ...secondaryModels];

  const gridOffsetKm =
    Math.round(
      (haversineDistanceMeters(
        bundle.requestedLatitude,
        bundle.requestedLongitude,
        bundle.providerLatitude,
        bundle.providerLongitude
      ) /
        1000) *
        10
    ) / 10;

  const ageMs = Math.max(0, nowMs - bundle.fetchedAt);
  const ttlRemainingMs = Math.max(0, CACHE_FRESH_MS - ageMs);
  const isStale = ageMs >= CACHE_FRESH_MS || context.isOffline || Boolean(bundle.isStale);

  const okTemps = allModels
    .filter((m) => m.status === 'ok' && m.temperatureC !== null)
    .map((m) => m.temperatureC as number);
  const tempSpreadC =
    okTemps.length >= 2
      ? Math.round((Math.max(...okTemps) - Math.min(...okTemps)) * 10) / 10
      : null;

  const okWinds = allModels
    .filter((m) => m.status === 'ok' && m.windSpeedKmh !== null)
    .map((m) => m.windSpeedKmh as number);
  const windSpreadKmh =
    okWinds.length >= 2
      ? Math.round((Math.max(...okWinds) - Math.min(...okWinds)) * 10) / 10
      : null;

  const invariants: PhysicalInvariantCheck[] = [];
  const discrepancies: DiscrepancyNotice[] = [];

  if (bundle.usedFallback) {
    discrepancies.push({
      id: 'fallback-provider-active',
      severity: 'warn',
      title: `Yedek hava durumu kaynağı aktif (${bundle.source})`,
      detail:
        bundle.fallbackReason ??
        'Birincil akış yanıt vermediği için yedek ücretsiz servis üzerinden veri sağlandı.',
    });
  }

  // 1. GPS & Grid Alignment Invariant
  if (gridOffsetKm > GRID_OFFSET_FAIL_KM) {
    invariants.push({
      id: 'grid-alignment',
      label: 'Konum–Izgara Hizalaması',
      status: 'fail',
      detail: `Sağlayıcı model ızgarası konumunuzdan ${gridOffsetKm.toFixed(1)} km uzakta.`,
    });
    discrepancies.push({
      id: 'grid-drift-fail',
      severity: 'error',
      title: 'Yüksek model ızgarası sapması',
      detail: `Open-Meteo ızgara merkezi (${bundle.providerLatitude.toFixed(2)}, ${bundle.providerLongitude.toFixed(2)}) istenen koordinattan ${gridOffsetKm.toFixed(1)} km sapmış görünüyor.`,
    });
  } else if (gridOffsetKm > GRID_OFFSET_WARN_KM) {
    invariants.push({
      id: 'grid-alignment',
      label: 'Konum–Izgara Hizalaması',
      status: 'warn',
      detail: `Model ızgarası konuma ${gridOffsetKm.toFixed(1)} km mesafede (kabul edilebilir sınır yakınında).`,
    });
    discrepancies.push({
      id: 'grid-drift-warn',
      severity: 'warn',
      title: 'Orta düzeyde ızgara mesafesi',
      detail: `En yakın model hücresi konumunuzun ${gridOffsetKm.toFixed(1)} km uzağında yer alıyor.`,
    });
  } else {
    invariants.push({
      id: 'grid-alignment',
      label: 'Konum–Izgara Hizalaması',
      status: 'pass',
      detail: `Model ızgarası istenen koordinatla ${gridOffsetKm.toFixed(1)} km içinde eşleşti.`,
    });
  }

  // 2. Daily & Current Temperature Coherence
  const today = bundle.daily[0];
  if (today && today.tempMin > today.tempMax) {
    invariants.push({
      id: 'temp-coherence',
      label: 'Sıcaklık Sınır Tutarlılığı',
      status: 'fail',
      detail: `Günlük minimum (${today.tempMin}°) maksimumdan (${today.tempMax}°) yüksek.`,
    });
    discrepancies.push({
      id: 'temp-min-max-inverted',
      severity: 'error',
      title: 'Tutarsız günlük sıcaklık aralığı',
      detail: 'API yanıtındaki günlük alt/üst sıcaklık sınırları ters görünüyor; yeniden doğrulama önerilir.',
    });
  } else if (
    today &&
    (bundle.current.temperature < today.tempMin - 4 ||
      bundle.current.temperature > today.tempMax + 4)
  ) {
    invariants.push({
      id: 'temp-coherence',
      label: 'Sıcaklık Sınır Tutarlılığı',
      status: 'warn',
      detail: `Anlık ${bundle.current.temperature}°C, günlük ${today.tempMin}°–${today.tempMax}°C aralığının dışında.`,
    });
  } else {
    invariants.push({
      id: 'temp-coherence',
      label: 'Sıcaklık Sınır Tutarlılığı',
      status: 'pass',
      detail: today
        ? `Anlık ${bundle.current.temperature.toFixed(1)}°C günlük ${today.tempMin.toFixed(0)}°–${today.tempMax.toFixed(0)}°C aralığıyla tutarlı.`
        : `Anlık sıcaklık (${bundle.current.temperature.toFixed(1)}°C) geçerli fiziksel sınırlar içinde.`,
    });
  }

  // 3. Humidity, Cloud Cover & Wind Gust Bounds
  const badHumidity =
    bundle.current.humidity !== null &&
    (bundle.current.humidity < 0 || bundle.current.humidity > 100);
  const badCloud =
    bundle.current.cloudCover !== null &&
    (bundle.current.cloudCover < 0 || bundle.current.cloudCover > 100);
  const badGust =
    bundle.current.windSpeed !== null &&
    bundle.current.windGusts !== null &&
    bundle.current.windGusts + 0.5 < bundle.current.windSpeed;

  if (badHumidity || badCloud || badGust) {
    invariants.push({
      id: 'atmospheric-bounds',
      label: 'Atmosferik Aralık ve Rüzgar Hamlesi',
      status: 'fail',
      detail: 'Nem, bulutluluk veya rüzgar hamlesi fiziksel sınırları aşıyor.',
    });
    discrepancies.push({
      id: 'atmospheric-bounds-fail',
      severity: 'error',
      title: 'Atmosferik ölçüm sınır dışı',
      detail: 'Alınan nem/bulut/hamle alanlarından biri fiziksel aralığın dışında; veriyi yeniden doğrulayın.',
    });
  } else {
    invariants.push({
      id: 'atmospheric-bounds',
      label: 'Atmosferik Aralık ve Rüzgar Hamlesi',
      status: 'pass',
      detail: 'Nem (%0–100), bulut oranı ve rüzgar hamlesi fiziksel kurallarla uyumlu.',
    });
  }

  // 4. Precipitation Non-Negativity & Signal Integrity
  const negativePrecip =
    (bundle.current.precipitation ?? 0) < 0 ||
    (bundle.current.rain ?? 0) < 0 ||
    (bundle.current.snowfall ?? 0) < 0;
  if (negativePrecip) {
    invariants.push({
      id: 'precip-bounds',
      label: 'Yağış Miktarı Bütünlüğü',
      status: 'fail',
      detail: 'Negatif yağış değeri saptandı.',
    });
  } else {
    invariants.push({
      id: 'precip-bounds',
      label: 'Yağış Miktarı Bütünlüğü',
      status: 'pass',
      detail: `Yağış alanları geçerli (${(bundle.current.precipitation ?? 0).toFixed(1)} mm).`,
    });
  }

  // 5. Freshness & Cache TTL Check
  if (context.isOffline) {
    invariants.push({
      id: 'freshness',
      label: 'Aktarım Tazeliği (12 dk TTL)',
      status: 'warn',
      detail: 'Cihaz çevrimdışı; son doğrulanan önbellek gösteriliyor.',
    });
    discrepancies.push({
      id: 'offline-stale',
      severity: 'warn',
      title: 'Çevrimdışı önbellek kullanılıyor',
      detail: 'İnternet bağlantısı olmadığından canlı Open-Meteo ve çapraz model doğrulaması yapılamıyor.',
    });
  } else if (isStale) {
    const minsAgo = Math.max(1, Math.round(ageMs / 60000));
    invariants.push({
      id: 'freshness',
      label: 'Aktarım Tazeliği (12 dk TTL)',
      status: 'warn',
      detail: `Veri ${minsAgo} dakika önce alındı; 12 dakikalık tazelik süresi doldu.`,
    });
    discrepancies.push({
      id: 'ttl-expired',
      severity: 'warn',
      title: 'Veri tazelik süresi doldu',
      detail: `Son aktarım ${minsAgo} dakika önce gerçekleşti. Güncel veri için yeniden doğrulayın.`,
    });
  } else {
    const minsAgo = Math.max(0, Math.round(ageMs / 60000));
    invariants.push({
      id: 'freshness',
      label: 'Aktarım Tazeliği (12 dk TTL)',
      status: 'pass',
      detail:
        minsAgo === 0
          ? 'Az önce canlı ağ yanıtından doğrulandı.'
          : `${minsAgo} dk önce alındı (kalan TTL ${Math.ceil(ttlRemainingMs / 60000)} dk).`,
    });
  }

  // 6. Cross-Model Consensus (ECMWF IFS + DWD ICON vs Open-Meteo Best Match)
  const failedSecondary = secondaryModels.filter((m) => m.status !== 'ok');
  if (context.isCrossChecking && secondaryModels.length === 0) {
    invariants.push({
      id: 'model-consensus',
      label: 'ECMWF & DWD Çapraz Kontrolü',
      status: 'pass',
      detail: 'ECMWF IFS ve DWD ICON referansları canlı sorgulanıyor…',
    });
  } else if (tempSpreadC === null) {
    invariants.push({
      id: 'model-consensus',
      label: 'ECMWF & DWD Çapraz Kontrolü',
      status: 'warn',
      detail: 'İkincil meteoroloji modelleri yanıt vermedi; tek kaynak doğrulanabildi.',
    });
    if (!context.isOffline) {
      discrepancies.push({
        id: 'secondary-unavailable',
        severity: 'warn',
        title: 'İkincil model doğrulaması eksik',
        detail:
          failedSecondary.map((m) => `${m.modelLabel}: ${m.errorReason ?? 'erişilemedi'}`).join(' · ') ||
          'ECMWF/DWD yanıtları alınamadı.',
      });
    }
  } else if (tempSpreadC >= MODEL_TEMP_SPREAD_HIGH_C) {
    invariants.push({
      id: 'model-consensus',
      label: 'ECMWF & DWD Çapraz Kontrolü',
      status: 'warn',
      detail: `Modeller arası sıcaklık yayılımı yüksek (ΔT ${tempSpreadC.toFixed(1)}°C).`,
    });
    discrepancies.push({
      id: 'model-temp-divergence',
      severity: 'warn',
      title: `Modeller arasında ${tempSpreadC.toFixed(1)}°C fark saptandı`,
      detail: `ECMWF IFS, DWD ICON ve Open-Meteo arasında yerel mikro-iklim veya cephe geçişi kaynaklı ${tempSpreadC.toFixed(1)}°C sıcaklık farkı var.`,
    });
  } else if (tempSpreadC >= MODEL_TEMP_SPREAD_WARN_C) {
    invariants.push({
      id: 'model-consensus',
      label: 'ECMWF & DWD Çapraz Kontrolü',
      status: 'warn',
      detail: `Modeller arası orta düzeyde sıcaklık farkı (ΔT ${tempSpreadC.toFixed(1)}°C).`,
    });
    discrepancies.push({
      id: 'model-temp-moderate',
      severity: 'warn',
      title: `Modeller arasında ${tempSpreadC.toFixed(1)}°C fark`,
      detail: `Çapraz kontrol modellerinde anlık sıcaklık farkı ${tempSpreadC.toFixed(1)}°C olarak ölçüldü.`,
    });
  } else {
    invariants.push({
      id: 'model-consensus',
      label: 'ECMWF & DWD Çapraz Kontrolü',
      status: 'pass',
      detail: `Modeller uyumlu (ΔT ${tempSpreadC.toFixed(1)}°C${windSpreadKmh !== null ? ` · ΔRüzgar ${windSpreadKmh.toFixed(0)} km/sa` : ''}).`,
    });
  }

  if (windSpreadKmh !== null && windSpreadKmh >= MODEL_WIND_SPREAD_WARN_KMH) {
    discrepancies.push({
      id: 'model-wind-divergence',
      severity: 'warn',
      title: `Rüzgar hızı modeller arasında ${windSpreadKmh.toFixed(0)} km/sa farklı`,
      detail: 'Referans modeller arasında rüzgar tahmini ayrışıyor; yerel topoğrafya etkisi olabilir.',
    });
  }

  if (context.isGeolocated && context.accuracyMeters !== null && context.accuracyMeters > 1000) {
    discrepancies.push({
      id: 'coarse-gps',
      severity: 'warn',
      title: `Kaba GPS hassasiyeti (±${context.accuracyMeters} m)`,
      detail: 'Tarayıcı yaklaşık konum döndürdüğünden hava verisi bu geniş yarıçap merkezinden alınmıştır.',
    });
  }

  // Final Verdict Resolution
  const hasFailInvariant = invariants.some((inv) => inv.status === 'fail');
  let verdict: VerificationVerdict = 'verified';
  let verdictLabel = 'Doğrulandı · Modeller uyumlu';

  if (context.isOffline || isStale) {
    verdict = 'stale';
    verdictLabel = context.isOffline
      ? 'Çevrimdışı · Önbellek verisi'
      : 'Güncel değil · Yenileme önerilir';
  } else if (hasFailInvariant || discrepancies.length > 0) {
    verdict = 'warning';
    verdictLabel = `${discrepancies.length} sapma / uyarı saptandı`;
  } else if (context.isCrossChecking) {
    verdict = 'degraded';
    verdictLabel = 'Çapraz modeller doğrulanıyor…';
  }

  const okModelsCount = allModels.filter((m) => m.status === 'ok').length;
  const summaryParts = [
    `${okModelsCount}/${allModels.length} model doğrulandı`,
    `ızgara farkı ${gridOffsetKm.toFixed(1)} km`,
  ];
  if (bundle.transferLatencyMs) {
    summaryParts.push(`${bundle.transferLatencyMs} ms`);
  }
  if (tempSpreadC !== null) {
    summaryParts.push(`ΔT ${tempSpreadC.toFixed(1)}°C`);
  }

  const resolvedLocationSource: LocationSourceKind =
    context.locationSource ?? (context.isGeolocated ? 'gps' : 'search');

  return {
    checkedAtMs: nowMs,
    verdict,
    verdictLabel,
    summaryLine: summaryParts.join(' · '),
    isCrossChecking: Boolean(context.isCrossChecking),
    gridOffsetKm,
    primaryLatencyMs: bundle.transferLatencyMs ?? null,
    ttlRemainingMs,
    gpsSummary: {
      geoState: context.geoState,
      isGeolocated: context.isGeolocated,
      locationSource: resolvedLocationSource,
      accuracyMeters: context.accuracyMeters,
      timestampMs: context.gpsTimestampMs,
      isSecureContext: context.isSecureContext,
      isEmbedded: context.isEmbedded,
      watchingGps: context.watchingGps,
      reverseGeocodeSource:
        resolvedLocationSource === 'gps'
          ? 'BigDataCloud'
          : resolvedLocationSource === 'ip'
            ? 'GeoJS / IPWhois (Yaklaşık Ağ Konumu)'
            : 'Open-Meteo Geocoding',
    },
    models: allModels,
    tempSpreadC,
    windSpreadKmh,
    invariants,
    discrepancies,
  };
}
