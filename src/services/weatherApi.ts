import {
  AirQualitySummary,
  AtmosphereTheme,
  DailyForecast,
  HourlyPoint,
  PlaceSearchResult,
  SavedPlace,
  TemperatureUnit,
  WeatherArchetype,
  WeatherBundle,
  WeatherSourceId,
} from '../types/weather';

import { logDiagnostic } from './geolocationService';

const SAVED_PLACES_KEY = 'alder_sky_saved_places_v3';
const ACTIVE_PLACE_ID_KEY = 'alder_sky_active_place_v2';
const UNIT_PREF_KEY = 'alder_sky_unit_v1';
const WEATHER_CACHE_KEY = 'alder_sky_weather_cache_v4';

export const CACHE_FRESH_MS = 12 * 60 * 1000; // 12 dakika TTL
export const DATA_STALE_HIDE_HOURS = 3;
export const DATA_STALE_HIDE_MS = DATA_STALE_HIDE_HOURS * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000; // İstek başına 8 saniye

export function isWeatherDataOlderThanStaleLimit(
  fetchedAtMs: number | null | undefined,
  nowMs = Date.now()
): boolean {
  if (
    typeof fetchedAtMs !== 'number' ||
    !Number.isFinite(fetchedAtMs) ||
    fetchedAtMs <= 0
  ) {
    return false;
  }
  return nowMs - fetchedAtMs > DATA_STALE_HIDE_MS;
}

export function europeanAqiLabel(aqi: number | null): string {
  if (aqi === null) return 'Veri yok';
  if (aqi <= 20) return 'İyi';
  if (aqi <= 40) return 'Makul';
  if (aqi <= 60) return 'Orta';
  if (aqi <= 80) return 'Kötü';
  if (aqi <= 100) return 'Çok kötü';
  return 'Aşırı kötü';
}

/* ---------- Safe Number & Validation Helpers ---------- */

export class HttpFetchError extends Error {
  status: number;
  retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = 'HttpFetchError';
    this.status = status;
    this.retryable = retryable;
  }
}

export type EndpointKey =
  | 'open-meteo-forecast'
  | 'open-meteo-ecmwf'
  | 'wttr-in'
  | 'open-meteo-aqi';

const CIRCUIT_COOLDOWN_MS = 60_000;
const endpointCooldownUntil = new Map<EndpointKey, number>();

export function isEndpointCoolingDown(key: EndpointKey, nowMs = Date.now()): boolean {
  const until = endpointCooldownUntil.get(key);
  if (!until) return false;
  if (nowMs >= until) {
    endpointCooldownUntil.delete(key);
    return false;
  }
  return true;
}

export function markEndpointFailure(key: EndpointKey, nowMs = Date.now()): void {
  endpointCooldownUntil.set(key, nowMs + CIRCUIT_COOLDOWN_MS);
}

export function markEndpointSuccess(key: EndpointKey): void {
  endpointCooldownUntil.delete(key);
}

export function resetEndpointHealth(): void {
  endpointCooldownUntil.clear();
}

export function getEndpointHealthSnapshot(
  nowMs = Date.now()
): Record<EndpointKey, 'healthy' | 'cooldown'> {
  return {
    'open-meteo-forecast': isEndpointCoolingDown('open-meteo-forecast', nowMs)
      ? 'cooldown'
      : 'healthy',
    'open-meteo-ecmwf': isEndpointCoolingDown('open-meteo-ecmwf', nowMs)
      ? 'cooldown'
      : 'healthy',
    'wttr-in': isEndpointCoolingDown('wttr-in', nowMs) ? 'cooldown' : 'healthy',
    'open-meteo-aqi': isEndpointCoolingDown('open-meteo-aqi', nowMs)
      ? 'cooldown'
      : 'healthy',
  };
}

export interface WeatherFetchDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
  bypassCircuitBreaker?: boolean;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function requireFiniteNumber(val: unknown, fieldName: string): number {
  const num = toFiniteNumber(val);
  if (num === null) {
    throw new HttpFetchError(`Missing or invalid "${fieldName}" in weather response.`, 422, false);
  }
  return num;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchJsonWithTimeoutAndRetry(
  url: string,
  externalSignal?: AbortSignal,
  deps?: WeatherFetchDeps
): Promise<Record<string, unknown>> {
  const fetchFn = deps?.fetchImpl ?? fetch;
  const timeoutMs = deps?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const baseRetryDelay = deps?.retryDelayMs ?? 320;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const attemptController = new AbortController();
    const onExternalAbort = () => attemptController.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    let timedOut = false;
    const timeoutId = globalThis.setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, timeoutMs);

    try {
      const response = await fetchFn(url, { signal: attemptController.signal });
      globalThis.clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (!response.ok) {
        const retryableStatus = response.status >= 500 || response.status === 429;
        const err = new HttpFetchError(
          `Weather request failed (${response.status}).`,
          response.status,
          retryableStatus
        );
        if (retryableStatus && attempt === 0) {
          lastError = err;
          await sleep(baseRetryDelay, externalSignal);
          continue;
        }
        throw err;
      }

      const json = (await response.json()) as unknown;
      if (!json || typeof json !== 'object') {
        throw new HttpFetchError('Unexpected response shape from weather service.', 422, false);
      }
      return json as Record<string, unknown>;
    } catch (err) {
      globalThis.clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (externalSignal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      if (err instanceof HttpFetchError && !err.retryable) {
        throw err;
      }

      lastError = timedOut
        ? new HttpFetchError(`Request timed out after ${timeoutMs} ms.`, 408, true)
        : err;

      if (attempt === 0) {
        await sleep(baseRetryDelay, externalSignal);
        continue;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Unable to complete weather request.');
}

/* ---------- Storage & Preferences ---------- */

export function loadSavedPlaces(): SavedPlace[] {
  try {
    const raw = localStorage.getItem(SAVED_PLACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is SavedPlace =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          item.id.length > 0 &&
          typeof item.name === 'string' &&
          item.name.length > 0 &&
          typeof item.country === 'string' &&
          typeof item.latitude === 'number' &&
          Number.isFinite(item.latitude) &&
          typeof item.longitude === 'number' &&
          Number.isFinite(item.longitude)
      );
    }
  } catch {
    // Empty user list when storage fails
  }
  return [];
}

export function persistSavedPlaces(places: SavedPlace[]): void {
  try {
    localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(places));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadActivePlaceId(places: SavedPlace[]): string | null {
  try {
    const stored = localStorage.getItem(ACTIVE_PLACE_ID_KEY);
    if (stored && places.some((p) => p.id === stored)) {
      return stored;
    }
  } catch {
    // Ignore
  }
  return places[0]?.id ?? null;
}

export function persistActivePlaceId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_PLACE_ID_KEY, id);
  } catch {
    // Ignore
  }
}

export function loadUnitPreference(): TemperatureUnit {
  try {
    const stored = localStorage.getItem(UNIT_PREF_KEY);
    if (stored === 'F' || stored === 'C') return stored;
  } catch {
    // Ignore
  }
  return 'C';
}

export function persistUnitPreference(unit: TemperatureUnit): void {
  try {
    localStorage.setItem(UNIT_PREF_KEY, unit);
  } catch {
    // Ignore
  }
}

const VALID_WEATHER_SOURCES = new Set<WeatherSourceId>([
  'Open-Meteo',
  'Open-Meteo ECMWF',
  'wttr.in',
]);

export function readCachedWeather(placeId: string): WeatherBundle | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, WeatherBundle>;
    const entry = map[placeId];
    if (
      !entry ||
      !VALID_WEATHER_SOURCES.has(entry.source) ||
      typeof entry.fetchedAt !== 'number' ||
      !Number.isFinite(entry.fetchedAt) ||
      typeof entry.requestedLatitude !== 'number' ||
      !Number.isFinite(entry.requestedLatitude) ||
      typeof entry.requestedLongitude !== 'number' ||
      !Number.isFinite(entry.requestedLongitude) ||
      typeof entry.providerLatitude !== 'number' ||
      !Number.isFinite(entry.providerLatitude) ||
      typeof entry.providerLongitude !== 'number' ||
      !Number.isFinite(entry.providerLongitude) ||
      typeof entry.timezone !== 'string' ||
      !entry.timezone ||
      typeof entry.utcOffsetSeconds !== 'number' ||
      !Number.isFinite(entry.utcOffsetSeconds) ||
      !entry.current ||
      typeof entry.current.temperature !== 'number' ||
      !Number.isFinite(entry.current.temperature) ||
      typeof entry.current.timeIso !== 'string' ||
      !Array.isArray(entry.hourly) ||
      entry.hourly.length === 0 ||
      !Array.isArray(entry.daily) ||
      entry.daily.length === 0
    ) {
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}

export function isCacheFresh(bundle: WeatherBundle | null): boolean {
  if (!bundle) return false;
  return Date.now() - bundle.fetchedAt < CACHE_FRESH_MS;
}

export function writeCachedWeather(bundle: WeatherBundle): void {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    const map: Record<string, WeatherBundle> = raw ? JSON.parse(raw) : {};
    map[bundle.place.id] = bundle;
    const keys = Object.keys(map);
    if (keys.length > 10) {
      keys
        .sort((a, b) => (map[a]?.fetchedAt ?? 0) - (map[b]?.fetchedAt ?? 0))
        .slice(0, keys.length - 10)
        .forEach((k) => {
          delete map[k];
        });
    }
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota limits
  }
}

export function patchCachedWeatherAirQuality(
  placeId: string,
  fetchedAt: number,
  airQuality: AirQualitySummary
): void {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return;
    const map = JSON.parse(raw) as Record<string, WeatherBundle>;
    const existing = map[placeId];
    if (!existing || existing.fetchedAt !== fetchedAt) return;
    map[placeId] = {
      ...existing,
      airQuality,
    };
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota limits
  }
}

/* ---------- Formatting & Meteorological Helpers ---------- */

export function convertTemp(tempCelsius: number, unit: TemperatureUnit): number {
  if (unit === 'F') {
    return Math.round((tempCelsius * 9) / 5 + 32);
  }
  return Math.round(tempCelsius);
}

export function formatSpeed(kmh: number | null, unit: TemperatureUnit): string {
  if (kmh === null) return '—';
  if (unit === 'F') {
    return `${Math.round(kmh * 0.621371)} mph`;
  }
  return `${Math.round(kmh)} km/sa`;
}

export function formatCoordinates(lat: number, lon: number, decimals = 2): string {
  const latLabel = `${Math.abs(lat).toFixed(decimals)}° ${lat >= 0 ? 'K' : 'G'}`;
  const lonLabel = `${Math.abs(lon).toFixed(decimals)}° ${lon >= 0 ? 'D' : 'B'}`;
  return `${latLabel}, ${lonLabel}`;
}

export function compassDirection(degrees: number | null): string {
  if (degrees === null) return '';
  const dirs = ['K', 'KKD', 'KD', 'DKD', 'D', 'DGD', 'GD', 'GGD', 'G', 'GGB', 'GB', 'BGB', 'B', 'BKB', 'KB', 'KKB'];
  const normalized = ((degrees % 360) + 360) % 360;
  const index = Math.round(normalized / 22.5) % 16;
  return dirs[index];
}

export function windNaturalLabel(kmh: number | null): string {
  if (kmh === null) return 'Rüzgar verisi yok';
  if (kmh < 6) return 'Sakin hava';
  if (kmh < 14) return 'Hafif esinti';
  if (kmh < 25) return 'Tatlı esinti';
  if (kmh < 39) return 'Sert esinti';
  if (kmh < 55) return 'Kuvvetli rüzgar';
  return 'Fırtına şiddetinde';
}

export function uvDescription(uv: number | null): string {
  if (uv === null) return 'Veri yok';
  if (uv < 3) return 'Düşük';
  if (uv < 6) return 'Orta';
  if (uv < 8) return 'Yüksek';
  if (uv < 11) return 'Çok yüksek';
  return 'Aşırı';
}

export function describeWeatherCode(code: number, isDay = true): {
  archetype: WeatherArchetype;
  conditionTitle: string;
} {
  if (code === 0 || code === 1) {
    if (!isDay) {
      return {
        archetype: 'night',
        conditionTitle: code === 0 ? 'Açık Gece' : 'Az Bulutlu Gece',
      };
    }
    return {
      archetype: 'clear',
      conditionTitle: code === 0 ? 'Açık' : 'Az Bulutlu',
    };
  }
  if (code === 2) {
    return {
      archetype: isDay ? 'partlyCloudy' : 'night',
      conditionTitle: 'Parçalı Bulutlu',
    };
  }
  if (code === 3) {
    return {
      archetype: 'overcast',
      conditionTitle: 'Kapalı',
    };
  }
  if (code === 45 || code === 48) {
    return {
      archetype: 'mist',
      conditionTitle: code === 48 ? 'Kırağılı Sis' : 'Sisli',
    };
  }
  if (code >= 51 && code <= 57) {
    return {
      archetype: 'rain',
      conditionTitle: 'Çiseleyen Yağmur',
    };
  }
  if (code === 61 || code === 66 || code === 80) {
    return {
      archetype: 'rain',
      conditionTitle: 'Hafif Yağmur',
    };
  }
  if (code === 63 || code === 65 || code === 67 || code === 81 || code === 82) {
    return {
      archetype: 'rain',
      conditionTitle: 'Kuvvetli Yağmur',
    };
  }
  if (code >= 71 && code <= 77) {
    return {
      archetype: 'snow',
      conditionTitle: 'Kar Yağışlı',
    };
  }
  if (code === 85 || code === 86) {
    return {
      archetype: 'snow',
      conditionTitle: 'Kar Sağanağı',
    };
  }
  if (code >= 95) {
    return {
      archetype: 'storm',
      conditionTitle: 'Gök Gürültülü Sağanak',
    };
  }
  return {
    archetype: isDay ? 'partlyCloudy' : 'night',
    conditionTitle: 'Değişken Gökyüzü',
  };
}

export function getAtmosphereTheme(code: number, isDay: boolean): AtmosphereTheme {
  const { archetype, conditionTitle } = describeWeatherCode(code, isDay);

  switch (archetype) {
    case 'clear':
      return {
        archetype,
        conditionTitle,
        primaryWash: '#8FAEC2',
        secondaryWash: '#F2DF9F',
        mistWash: '#8FA68E',
        accentInk: '#9E5338',
      };
    case 'partlyCloudy':
      return {
        archetype,
        conditionTitle,
        primaryWash: '#B8CEDB',
        secondaryWash: '#FAF0C8',
        mistWash: '#9AAAB5',
        accentInk: '#4E748C',
      };
    case 'overcast':
      return {
        archetype,
        conditionTitle,
        primaryWash: '#9AAAB5',
        secondaryWash: '#CBD3D8',
        mistWash: '#8FA68E',
        accentInk: '#455866',
      };
    case 'rain':
    case 'mist':
      return {
        archetype,
        conditionTitle,
        primaryWash: '#6E818F',
        secondaryWash: '#B8CEDB',
        mistWash: '#8FA68E',
        accentInk: '#455866',
      };
    case 'storm':
      return {
        archetype,
        conditionTitle,
        primaryWash: '#455866',
        secondaryWash: '#C47557',
        mistWash: '#9C8269',
        accentInk: '#9E5338',
      };
    case 'snow':
      return {
        archetype,
        conditionTitle,
        primaryWash: '#CBD3D8',
        secondaryWash: '#D5E2EA',
        mistWash: '#8FA68E',
        accentInk: '#4E748C',
      };
    case 'night':
    default:
      return {
        archetype,
        conditionTitle,
        primaryWash: '#4E748C',
        secondaryWash: '#F2DF9F',
        mistWash: '#DF9F86',
        accentInk: '#455866',
      };
  }
}

export function composeNaturalistNote(bundle: WeatherBundle, unit: TemperatureUnit): string {
  const { current, daily } = bundle;
  const today = daily[0];
  const windLabel = windNaturalLabel(current.windSpeed).toLowerCase();
  const dir = compassDirection(current.windDirection);
  const dirPhrase = dir ? ` (${dir})` : '';
  const humidityClause = current.humidity !== null ? ` · %${current.humidity} nem` : '';
  const { archetype } = describeWeatherCode(current.weatherCode, current.isDay);

  const tempDiff = today ? Math.round(today.tempMax - today.tempMin) : null;
  const spreadClause =
    tempDiff !== null && tempDiff >= 10
      ? 'sabah serinliği ile öğle sıcaklığı arasında belirgin bir farkla'
      : 'gün boyu dengeli seyreden sıcaklıkla';

  if (archetype === 'storm') {
    return `Yoğun bulut kümeleri toplanıyor; ${windLabel}${dirPhrase} ve yer seviyesinde nemli hava etkili.`;
  }
  if (archetype === 'rain') {
    return `Ufuk boyunca yağış geçişleri${humidityClause}; ${windLabel}${dirPhrase}.`;
  }
  if (archetype === 'snow') {
    const highStr = today ? `${convertTemp(today.tempMax, unit)}°` : 'donma noktası';
    return `Sakin kış gökyüzü; ${windLabel} ile birlikte gün içinde en yüksek ${highStr} civarı.`;
  }
  if (archetype === 'mist') {
    return `Yeryüzüne yakın ince sis örtüsü; durgun hava ve serin nem ufku yumuşatıyor.`;
  }
  if (archetype === 'night') {
    return `Sakin gece havası çöküyor${humidityClause}; açık gökyüzü altında ${windLabel}${dirPhrase}.`;
  }
  if (archetype === 'clear') {
    return `Temiz bir ufukta kesintisiz ışık ve ${spreadClause}; ${windLabel}${dirPhrase}.`;
  }
  return `Soluk gün ışığını süzen katmanlı bulutlar, ${spreadClause}; ${formatSpeed(current.windSpeed, unit)} hızında rüzgar.`;
}

export function formatLocalClock(timezone: string, utcOffsetSeconds = 0): string {
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
  } catch {
    const shifted = new Date(Date.now() + utcOffsetSeconds * 1000);
    return new Intl.DateTimeFormat('tr-TR', {
      timeZone: 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(shifted);
  }
}

export function formatLocalDate(timezone: string, utcOffsetSeconds = 0): string {
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      timeZone: timezone,
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    }).format(new Date());
  } catch {
    const shifted = new Date(Date.now() + utcOffsetSeconds * 1000);
    return new Intl.DateTimeFormat('tr-TR', {
      timeZone: 'UTC',
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    }).format(shifted);
  }
}

export function formatUpdatedTime(timestampMs: number): string {
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(timestampMs));
  } catch {
    return '';
  }
}

export function formatTimeShort(isoString: string | null): string {
  if (!isoString) return '—';
  const timePart = isoString.split('T')[1];
  if (!timePart || timePart.length < 5) return '—';
  return timePart.slice(0, 5);
}

export function getSolarProgress(
  sunriseIso: string | null,
  sunsetIso: string | null,
  currentIso: string
): number {
  if (!sunriseIso || !sunsetIso) return 0.5;
  const parseMinutes = (iso: string) => {
    const t = iso.split('T')[1];
    if (!t) return 0;
    const [h, m] = t.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const rise = parseMinutes(sunriseIso);
  const set = parseMinutes(sunsetIso);
  const now = parseMinutes(currentIso);
  if (set <= rise) return 0.5;
  if (now <= rise) return 0;
  if (now >= set) return 1;
  return (now - rise) / (set - rise);
}

function isHourInDaylight(hourIso: string, daily: DailyForecast[]): boolean {
  const datePart = hourIso.slice(0, 10);
  const dayMatch = daily.find((d) => d.dateIso === datePart) ?? daily[0];
  if (!dayMatch?.sunriseIso || !dayMatch?.sunsetIso) {
    const h = Number(hourIso.slice(11, 13));
    return h >= 6 && h < 19;
  }
  return hourIso >= dayMatch.sunriseIso && hourIso <= dayMatch.sunsetIso;
}

/* ---------- Deduplicated Open-Meteo Geocoding & Forecast Calls ---------- */

const inFlightWeatherRequests = new Map<string, Promise<WeatherBundle>>();
const inFlightSearchRequests = new Map<string, Promise<PlaceSearchResult[]>>();

export async function searchPlaces(
  query: string,
  signal?: AbortSignal
): Promise<PlaceSearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const dedupeKey = trimmed.toLowerCase();
  const existing = inFlightSearchRequests.get(dedupeKey);
  if (existing && !signal) {
    return existing;
  }

  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    trimmed
  )}&count=8&language=tr&format=json`;

  const promise = (async () => {
    const data = await fetchJsonWithTimeoutAndRetry(url, signal);
    const rawResults = data.results;
    if (!Array.isArray(rawResults)) return [];

    const validated: PlaceSearchResult[] = [];
    for (const row of rawResults) {
      if (!row || typeof row !== 'object') continue;
      const item = row as Record<string, unknown>;
      const lat = toFiniteNumber(item.latitude);
      const lon = toFiniteNumber(item.longitude);
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name || lat === null || lon === null) continue;

      validated.push({
        id: String(item.id ?? `${name}-${lat.toFixed(3)}-${lon.toFixed(3)}`),
        name,
        admin1: typeof item.admin1 === 'string' && item.admin1.trim() ? item.admin1.trim() : undefined,
        admin2: typeof item.admin2 === 'string' && item.admin2.trim() ? item.admin2.trim() : undefined,
        country: typeof item.country === 'string' ? item.country.trim() : '',
        latitude: lat,
        longitude: lon,
        elevation: toFiniteNumber(item.elevation),
        timezone: typeof item.timezone === 'string' ? item.timezone : undefined,
      });
    }
    return validated;
  })();

  if (!signal) {
    inFlightSearchRequests.set(dedupeKey, promise);
  }
  try {
    return await promise;
  } finally {
    inFlightSearchRequests.delete(dedupeKey);
  }
}

export function validateAndParseForecast(
  data: Record<string, unknown>,
  place: SavedPlace,
  source: WeatherSourceId = 'Open-Meteo'
): WeatherBundle {
  const providerLat = requireFiniteNumber(data.latitude, 'latitude');
  const providerLon = requireFiniteNumber(data.longitude, 'longitude');
  if (
    providerLat < -90 ||
    providerLat > 90 ||
    providerLon < -180 ||
    providerLon > 180
  ) {
    throw new HttpFetchError('Open-Meteo returned out-of-range coordinates.', 422, false);
  }
  const latDiff = Math.abs(providerLat - place.latitude);
  const rawLonDiff = Math.abs(providerLon - place.longitude);
  const lonDiff = Math.min(rawLonDiff, 360 - rawLonDiff);
  if (latDiff > 2.0 || lonDiff > 2.5) {
    throw new HttpFetchError(
      'Open-Meteo returned coordinates mismatched with the requested location.',
      422,
      false
    );
  }

  const currentRaw = data.current as Record<string, unknown> | undefined;
  const hourlyRaw = data.hourly as Record<string, unknown> | undefined;
  const dailyRaw = data.daily as Record<string, unknown> | undefined;

  if (!currentRaw || typeof currentRaw !== 'object') {
    throw new Error('Forecast response missing current conditions.');
  }
  if (!hourlyRaw || !Array.isArray(hourlyRaw.time) || hourlyRaw.time.length === 0) {
    throw new Error('Forecast response missing hourly timeline.');
  }
  if (!dailyRaw || !Array.isArray(dailyRaw.time) || dailyRaw.time.length === 0) {
    throw new Error('Forecast response missing daily forecast.');
  }

  const timezone = typeof data.timezone === 'string' && data.timezone ? data.timezone : 'UTC';
  const utcOffsetSeconds = toFiniteNumber(data.utc_offset_seconds) ?? 0;
  const gridElevation = toFiniteNumber(data.elevation) ?? place.elevation ?? null;

  const currentTime =
    typeof currentRaw.time === 'string' && currentRaw.time.trim()
      ? currentRaw.time
      : String(hourlyRaw.time[0] ?? '');
  if (!currentTime) {
    throw new Error('Forecast response missing valid timestamp.');
  }
  const currentTemp = requireFiniteNumber(currentRaw.temperature_2m, 'current.temperature_2m');
  const currentCode = requireFiniteNumber(currentRaw.weather_code, 'current.weather_code');
  const isDayVal = toFiniteNumber(currentRaw.is_day);

  const dailyTimes = dailyRaw.time as unknown[];
  const dailyCodes = Array.isArray(dailyRaw.weather_code) ? dailyRaw.weather_code : [];
  const dailyMax = Array.isArray(dailyRaw.temperature_2m_max) ? dailyRaw.temperature_2m_max : [];
  const dailyMin = Array.isArray(dailyRaw.temperature_2m_min) ? dailyRaw.temperature_2m_min : [];
  const dailyApparentMax = Array.isArray(dailyRaw.apparent_temperature_max)
    ? dailyRaw.apparent_temperature_max
    : [];
  const dailyApparentMin = Array.isArray(dailyRaw.apparent_temperature_min)
    ? dailyRaw.apparent_temperature_min
    : [];
  const dailyPrecipProb = Array.isArray(dailyRaw.precipitation_probability_max)
    ? dailyRaw.precipitation_probability_max
    : [];
  const dailyPrecipSum = Array.isArray(dailyRaw.precipitation_sum) ? dailyRaw.precipitation_sum : [];
  const dailySunrise = Array.isArray(dailyRaw.sunrise) ? dailyRaw.sunrise : [];
  const dailySunset = Array.isArray(dailyRaw.sunset) ? dailyRaw.sunset : [];
  const dailyUv = Array.isArray(dailyRaw.uv_index_max) ? dailyRaw.uv_index_max : [];
  const dailyWind = Array.isArray(dailyRaw.wind_speed_10m_max) ? dailyRaw.wind_speed_10m_max : [];

  const dailyAll: DailyForecast[] = [];
  for (let idx = 0; idx < dailyTimes.length; idx++) {
    const rawDate = dailyTimes[idx];
    const dateStr = typeof rawDate === 'string' ? rawDate : '';
    const tMax = toFiniteNumber(dailyMax[idx]);
    const tMin = toFiniteNumber(dailyMin[idx]);
    if (!dateStr || tMax === null || tMin === null) continue;

    const [y, m, d] = dateStr.split('-').map(Number);
    const utcDate = new Date(Date.UTC(y, (m || 1) - 1, d || 1));

    const rawSunrise = dailySunrise[idx];
    const rawSunset = dailySunset[idx];

    dailyAll.push({
      dateIso: dateStr,
      dayShort: '',
      dayFull: '',
      dateLabel: new Intl.DateTimeFormat('tr-TR', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).format(utcDate),
      weatherCode: toFiniteNumber(dailyCodes[idx]) ?? 0,
      tempMax: tMax,
      tempMin: tMin,
      apparentTempMax: toFiniteNumber(dailyApparentMax[idx]),
      apparentTempMin: toFiniteNumber(dailyApparentMin[idx]),
      precipitationProbMax: toFiniteNumber(dailyPrecipProb[idx]),
      precipitationSum: toFiniteNumber(dailyPrecipSum[idx]),
      sunriseIso: typeof rawSunrise === 'string' ? rawSunrise : null,
      sunsetIso: typeof rawSunset === 'string' ? rawSunset : null,
      uvIndexMax: toFiniteNumber(dailyUv[idx]),
      windSpeedMax: toFiniteNumber(dailyWind[idx]),
    });
  }

  const currentDateStr = currentTime.slice(0, 10);
  const todayDailyIdx = Math.max(
    0,
    dailyAll.findIndex((d) => d.dateIso >= currentDateStr)
  );
  const yesterdayDaily = todayDailyIdx > 0 ? dailyAll[todayDailyIdx - 1] : null;
  const daily = dailyAll.slice(todayDailyIdx, todayDailyIdx + 7).map((item, idx) => {
    const [y, m, d] = item.dateIso.split('-').map(Number);
    const utcDate = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    return {
      ...item,
      dayShort:
        idx === 0
          ? 'Bugün'
          : new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' }).format(utcDate),
      dayFull:
        idx === 0
          ? 'Bugün'
          : new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' }).format(utcDate),
    };
  });

  if (daily.length === 0) {
    throw new Error('Günlük tahminde geçerli veri bulunamadı.');
  }

  const hourlyTimes = hourlyRaw.time as unknown[];
  const hourlyTemps = Array.isArray(hourlyRaw.temperature_2m) ? hourlyRaw.temperature_2m : [];
  const hourlyApparent = Array.isArray(hourlyRaw.apparent_temperature)
    ? hourlyRaw.apparent_temperature
    : [];
  const hourlyHumidity = Array.isArray(hourlyRaw.relative_humidity_2m)
    ? hourlyRaw.relative_humidity_2m
    : [];
  const hourlyPrecipProb = Array.isArray(hourlyRaw.precipitation_probability)
    ? hourlyRaw.precipitation_probability
    : [];
  const hourlyPrecip = Array.isArray(hourlyRaw.precipitation) ? hourlyRaw.precipitation : [];
  const hourlyCodes = Array.isArray(hourlyRaw.weather_code) ? hourlyRaw.weather_code : [];
  const hourlyCloudCover = Array.isArray(hourlyRaw.cloud_cover) ? hourlyRaw.cloud_cover : [];
  const hourlyWinds = Array.isArray(hourlyRaw.wind_speed_10m) ? hourlyRaw.wind_speed_10m : [];

  const currentHourPrefix = currentTime.slice(0, 13);
  let startIdx = hourlyTimes.findIndex(
    (t) => typeof t === 'string' && t.startsWith(currentHourPrefix)
  );
  if (startIdx < 0) startIdx = 0;

  // Match same hour 24 hours earlier from past_days=1
  let yesterdayTempCelsius: number | null = null;
  if (startIdx >= 24) {
    yesterdayTempCelsius = toFiniteNumber(hourlyTemps[startIdx - 24]);
  } else if (yesterdayDaily) {
    const targetHour = currentTime.slice(11, 13);
    const yPrefix = `${yesterdayDaily.dateIso}T${targetHour}`;
    const yIdx = hourlyTimes.findIndex((t) => typeof t === 'string' && t.startsWith(yPrefix));
    if (yIdx >= 0) {
      yesterdayTempCelsius = toFiniteNumber(hourlyTemps[yIdx]);
    }
  }

  const hourly: HourlyPoint[] = [];
  for (let i = startIdx; i < Math.min(startIdx + 24, hourlyTimes.length); i++) {
    const rawIso = hourlyTimes[i];
    const iso = typeof rawIso === 'string' ? rawIso : '';
    const temp = toFiniteNumber(hourlyTemps[i]);
    if (!iso || temp === null) continue;

    const hourStr = iso.slice(11, 13);
    const clockLabel = `${hourStr.padStart(2, '0')}:00`;

    hourly.push({
      timeIso: iso,
      hourLabel: i === startIdx ? 'Şimdi' : clockLabel,
      temperature: temp,
      apparentTemperature: toFiniteNumber(hourlyApparent[i]),
      humidity: toFiniteNumber(hourlyHumidity[i]),
      precipitationProbability: toFiniteNumber(hourlyPrecipProb[i]),
      precipitation: toFiniteNumber(hourlyPrecip[i]),
      weatherCode:
        i === startIdx ? currentCode : (toFiniteNumber(hourlyCodes[i]) ?? currentCode),
      cloudCover:
        i === startIdx
          ? (toFiniteNumber(currentRaw.cloud_cover) ?? toFiniteNumber(hourlyCloudCover[i]))
          : toFiniteNumber(hourlyCloudCover[i]),
      windSpeed: toFiniteNumber(hourlyWinds[i]),
      isDay: i === startIdx ? (isDayVal === null ? isHourInDaylight(iso, daily) : isDayVal === 1) : isHourInDaylight(iso, daily),
    });
  }

  if (hourly.length === 0) {
    throw new Error('Saatlik tahminde geçerli veri bulunamadı.');
  }

  return {
    place: {
      ...place,
      elevation: gridElevation,
      timezone,
    },
    source,
    requestedLatitude: place.latitude,
    requestedLongitude: place.longitude,
    providerLatitude: providerLat,
    providerLongitude: providerLon,
    timezone,
    utcOffsetSeconds,
    elevation: gridElevation,
    current: {
      temperature: currentTemp,
      apparentTemperature: toFiniteNumber(currentRaw.apparent_temperature),
      humidity: toFiniteNumber(currentRaw.relative_humidity_2m),
      precipitation: toFiniteNumber(currentRaw.precipitation),
      rain: toFiniteNumber(currentRaw.rain),
      showers: toFiniteNumber(currentRaw.showers),
      snowfall: toFiniteNumber(currentRaw.snowfall),
      cloudCover: toFiniteNumber(currentRaw.cloud_cover),
      pressureMsl: toFiniteNumber(currentRaw.pressure_msl),
      weatherCode: currentCode,
      windSpeed: toFiniteNumber(currentRaw.wind_speed_10m),
      windDirection: toFiniteNumber(currentRaw.wind_direction_10m),
      windGusts: toFiniteNumber(currentRaw.wind_gusts_10m),
      isDay: isDayVal === null ? true : isDayVal === 1,
      timeIso: currentTime,
    },
    hourly,
    daily,
    yesterdayTempCelsius,
    yesterdayMaxCelsius: yesterdayDaily ? yesterdayDaily.tempMax : null,
    airQuality: null,
    fetchedAt: Date.now(),
    usedFallback: source !== 'Open-Meteo',
  };
}

function wwoToWmoCode(wwoRaw: number): number {
  const code = Math.round(wwoRaw);
  if (code === 113) return 0;
  if (code === 116) return 2;
  if (code === 119 || code === 122) return 3;
  if (code === 143 || code === 248 || code === 260) return 45;
  if (code === 176 || code === 263 || code === 266 || code === 293 || code === 296 || code === 353) {
    return 61;
  }
  if (code === 299 || code === 302 || code === 305 || code === 308 || code === 356 || code === 359) {
    return 65;
  }
  if (
    code === 179 ||
    code === 182 ||
    code === 185 ||
    code === 227 ||
    code === 230 ||
    code === 323 ||
    code === 326 ||
    code === 329 ||
    code === 332 ||
    code === 335 ||
    code === 338 ||
    code === 368 ||
    code === 371 ||
    code === 374 ||
    code === 377
  ) {
    return 73;
  }
  if (code === 200 || code === 386 || code === 389 || code === 392 || code === 395) return 95;
  return 2;
}

function parseWttrClockToIso(dateIso: string, rawTimeStr: unknown): string | null {
  if (typeof rawTimeStr !== 'string') return null;
  const m = rawTimeStr.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ampm = m[3].toUpperCase();
  if (ampm === 'PM' && hh < 12) hh += 12;
  if (ampm === 'AM' && hh === 12) hh = 0;
  return `${dateIso}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function validateAndParseWttrFallback(
  data: Record<string, unknown>,
  place: SavedPlace
): WeatherBundle {
  const curArr = Array.isArray(data.current_condition) ? data.current_condition : [];
  const curRaw = curArr[0] as Record<string, unknown> | undefined;
  const weatherArr = Array.isArray(data.weather) ? data.weather : [];
  if (!curRaw || typeof curRaw !== 'object' || weatherArr.length === 0) {
    throw new HttpFetchError('wttr.in response missing forecast data.', 422, false);
  }

  const areaArr = Array.isArray(data.nearest_area) ? data.nearest_area : [];
  const area = areaArr[0] as Record<string, unknown> | undefined;
  const providerLat = toFiniteNumber(area?.latitude) ?? place.latitude;
  const providerLon = toFiniteNumber(area?.longitude) ?? place.longitude;

  const latDiff = Math.abs(providerLat - place.latitude);
  const lonDiff = Math.min(
    Math.abs(providerLon - place.longitude),
    360 - Math.abs(providerLon - place.longitude)
  );
  if (latDiff > 2.5 || lonDiff > 3.0) {
    throw new HttpFetchError('wttr.in returned coordinates mismatched with location.', 422, false);
  }

  const currentTemp = requireFiniteNumber(curRaw.temp_C, 'wttr.temp_C');
  const wwoCode = toFiniteNumber(curRaw.weatherCode) ?? 116;
  const currentCode = wwoToWmoCode(wwoCode);

  const nowDate = new Date();
  const approxOffsetHours = Math.round(place.longitude / 15);
  const utcOffsetSeconds = approxOffsetHours * 3600;
  const localNow = new Date(nowDate.getTime() + utcOffsetSeconds * 1000);
  const currentDateFallback = localNow.toISOString().slice(0, 10);
  const currentHourNum = localNow.getUTCHours();

  const daily: DailyForecast[] = [];
  const rawHourlyPoints: HourlyPoint[] = [];

  weatherArr.slice(0, 7).forEach((dayObj, idx) => {
    if (!dayObj || typeof dayObj !== 'object') return;
    const dRec = dayObj as Record<string, unknown>;
    const dateStr =
      typeof dRec.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dRec.date)
        ? dRec.date
        : currentDateFallback;
    const tMax = requireFiniteNumber(dRec.maxtempC, `wttr.daily[${idx}].maxtempC`);
    const tMin = requireFiniteNumber(dRec.mintempC, `wttr.daily[${idx}].mintempC`);
    const astro = Array.isArray(dRec.astronomy) ? (dRec.astronomy[0] as Record<string, unknown>) : undefined;
    const sunriseIso = parseWttrClockToIso(dateStr, astro?.sunrise);
    const sunsetIso = parseWttrClockToIso(dateStr, astro?.sunset);

    const [y, m, d] = dateStr.split('-').map(Number);
    const utcDate = new Date(Date.UTC(y, (m || 1) - 1, d || 1));

    const slots = Array.isArray(dRec.hourly) ? (dRec.hourly as Array<Record<string, unknown>>) : [];
    let dayMaxPrecipProb: number | null = null;
    let dayPrecipSum = 0;
    let dayWindMax = 0;
    let representativeCode = currentCode;

    slots.forEach((slot, sIdx) => {
      if (!slot || typeof slot !== 'object') return;
      const slotTemp = toFiniteNumber(slot.tempC);
      if (slotTemp === null) return;
      const slotHourRaw = toFiniteNumber(slot.time) ?? sIdx * 300;
      const baseHour = Math.max(0, Math.min(21, Math.floor(slotHourRaw / 100)));
      const chance = toFiniteNumber(slot.chanceofrain);
      const precipMm = toFiniteNumber(slot.precipMM) ?? 0;
      const wind = toFiniteNumber(slot.windspeedKmph);
      const code = wwoToWmoCode(toFiniteNumber(slot.weatherCode) ?? wwoCode);
      const cloud = toFiniteNumber(slot.cloudcover);
      const feels = toFiniteNumber(slot.FeelsLikeC);
      const hum = toFiniteNumber(slot.humidity);

      if (chance !== null) {
        dayMaxPrecipProb = dayMaxPrecipProb === null ? chance : Math.max(dayMaxPrecipProb, chance);
      }
      dayPrecipSum += Math.max(0, precipMm);
      if (wind !== null) dayWindMax = Math.max(dayWindMax, wind);
      if (sIdx === 4) representativeCode = code;

      for (let step = 0; step < 3; step++) {
        const h = baseHour + step;
        if (h > 23) continue;
        const iso = `${dateStr}T${String(h).padStart(2, '0')}:00`;
        const isDay = sunriseIso && sunsetIso ? iso >= sunriseIso && iso <= sunsetIso : h >= 6 && h < 19;
        rawHourlyPoints.push({
          timeIso: iso,
          hourLabel: `${String(h).padStart(2, '0')}:00`,
          temperature: slotTemp,
          apparentTemperature: feels,
          humidity: hum,
          precipitationProbability: chance,
          precipitation: Math.round((precipMm / 3) * 10) / 10,
          weatherCode: code,
          cloudCover: cloud,
          windSpeed: wind,
          isDay,
        });
      }
    });

    daily.push({
      dateIso: dateStr,
      dayShort:
        idx === 0
          ? 'Bugün'
          : new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' }).format(utcDate),
      dayFull:
        idx === 0
          ? 'Bugün'
          : new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' }).format(utcDate),
      dateLabel: new Intl.DateTimeFormat('tr-TR', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).format(utcDate),
      weatherCode: representativeCode,
      tempMax: Math.max(tMax, tMin),
      tempMin: Math.min(tMax, tMin),
      apparentTempMax: null,
      apparentTempMin: null,
      precipitationProbMax: dayMaxPrecipProb,
      precipitationSum: Math.round(dayPrecipSum * 10) / 10,
      sunriseIso,
      sunsetIso,
      uvIndexMax: toFiniteNumber(dRec.uvIndex),
      windSpeedMax: dayWindMax > 0 ? Math.round(dayWindMax) : null,
    });
  });

  if (daily.length === 0 || rawHourlyPoints.length === 0) {
    throw new HttpFetchError('wttr.in forecast missing daily/hourly entries.', 422, false);
  }

  const currentIso = `${daily[0].dateIso}T${String(currentHourNum).padStart(2, '0')}:00`;
  let startIdx = rawHourlyPoints.findIndex((p) => p.timeIso >= currentIso);
  if (startIdx < 0) startIdx = 0;

  const hourly = rawHourlyPoints.slice(startIdx, startIdx + 24).map((pt, idx) => ({
    ...pt,
    hourLabel: idx === 0 ? 'Şimdi' : pt.hourLabel,
  }));
  if (hourly.length === 0) {
    throw new HttpFetchError('wttr.in hourly slice empty.', 422, false);
  }

  const isDay =
    daily[0].sunriseIso && daily[0].sunsetIso
      ? currentIso >= daily[0].sunriseIso && currentIso <= daily[0].sunsetIso
      : currentHourNum >= 6 && currentHourNum < 19;

  return {
    place: {
      ...place,
      timezone: place.timezone || 'UTC',
    },
    source: 'wttr.in',
    requestedLatitude: place.latitude,
    requestedLongitude: place.longitude,
    providerLatitude: providerLat,
    providerLongitude: providerLon,
    timezone: place.timezone || 'UTC',
    utcOffsetSeconds,
    elevation: place.elevation ?? null,
    current: {
      temperature: currentTemp,
      apparentTemperature: toFiniteNumber(curRaw.FeelsLikeC),
      humidity: toFiniteNumber(curRaw.humidity),
      precipitation: toFiniteNumber(curRaw.precipMM),
      rain: toFiniteNumber(curRaw.precipMM),
      showers: null,
      snowfall: null,
      cloudCover: toFiniteNumber(curRaw.cloudcover),
      pressureMsl: toFiniteNumber(curRaw.pressure),
      weatherCode: currentCode,
      windSpeed: toFiniteNumber(curRaw.windspeedKmph),
      windDirection: toFiniteNumber(curRaw.winddirDegree),
      windGusts: null,
      isDay,
      timeIso: currentIso,
    },
    hourly,
    daily,
    yesterdayTempCelsius: null,
    yesterdayMaxCelsius: null,
    airQuality: null,
    fetchedAt: Date.now(),
    usedFallback: true,
    fallbackReason: 'İkincil ücretsiz hava durumu kaynağı (wttr.in) kullanıldı.',
  };
}

export async function fetchAirQualitySummary(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
  deps?: WeatherFetchDeps
): Promise<AirQualitySummary | null> {
  if (!deps?.bypassCircuitBreaker && isEndpointCoolingDown('open-meteo-aqi')) {
    return null;
  }

  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'european_aqi,pm2_5,pm10',
    timezone: 'auto',
  });
  const url = `https://air-quality-api.open-meteo.com/v1/air-quality?${params.toString()}`;

  try {
    const data = await fetchJsonWithTimeoutAndRetry(url, signal, {
      ...deps,
      timeoutMs: deps?.timeoutMs ?? 5500,
    });
    markEndpointSuccess('open-meteo-aqi');
    const cur = data.current as Record<string, unknown> | undefined;
    if (!cur || typeof cur !== 'object') return null;
    const europeanAqi = toFiniteNumber(cur.european_aqi);
    const pm25 = toFiniteNumber(cur.pm2_5);
    const pm10 = toFiniteNumber(cur.pm10);
    if (europeanAqi === null && pm25 === null && pm10 === null) return null;

    return {
      europeanAqi: europeanAqi !== null ? Math.round(europeanAqi) : null,
      pm25: pm25 !== null ? Math.round(pm25 * 10) / 10 : null,
      pm10: pm10 !== null ? Math.round(pm10 * 10) / 10 : null,
      categoryLabel: europeanAqiLabel(europeanAqi),
      fetchedAt: Date.now(),
    };
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    markEndpointFailure('open-meteo-aqi');
    logDiagnostic('weather', 'warn', 'Hava kalitesi (AQI) verisi arka planda alınamadı.');
    return null;
  }
}

export function buildOpenMeteoForecastUrl(
  latitude: number,
  longitude: number,
  modelId?: string
): string {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: [
      'temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'is_day',
      'precipitation',
      'rain',
      'showers',
      'snowfall',
      'weather_code',
      'cloud_cover',
      'pressure_msl',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m',
    ].join(','),
    hourly: [
      'temperature_2m',
      'apparent_temperature',
      'precipitation_probability',
      'precipitation',
      'weather_code',
      'cloud_cover',
      'wind_speed_10m',
      'relative_humidity_2m',
    ].join(','),
    daily: [
      'weather_code',
      'temperature_2m_max',
      'temperature_2m_min',
      'apparent_temperature_max',
      'apparent_temperature_min',
      'sunrise',
      'sunset',
      'precipitation_probability_max',
      'precipitation_sum',
      'wind_speed_10m_max',
      'uv_index_max',
    ].join(','),
    timezone: 'auto',
    past_days: '1',
    forecast_days: '7',
    temperature_unit: 'celsius',
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
  });
  if (modelId) {
    params.set('models', modelId);
  }
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

export interface FetchWeatherOptions {
  signal?: AbortSignal;
  bypassDedupe?: boolean;
  deps?: WeatherFetchDeps;
  allowStaleFallback?: boolean;
}

export async function fetchWeatherForPlace(
  place: SavedPlace,
  signal?: AbortSignal,
  bypassDedupe = false,
  options?: Omit<FetchWeatherOptions, 'signal' | 'bypassDedupe'>
): Promise<WeatherBundle> {
  if (
    !Number.isFinite(place.latitude) ||
    place.latitude < -90 ||
    place.latitude > 90 ||
    !Number.isFinite(place.longitude) ||
    place.longitude < -180 ||
    place.longitude > 180
  ) {
    throw new HttpFetchError('Invalid location coordinates for weather request.', 400, false);
  }

  const dedupeKey = `${place.latitude.toFixed(5)},${place.longitude.toFixed(5)}`;
  const useDedupe = !bypassDedupe && !signal && !options?.deps;
  const existing = useDedupe ? inFlightWeatherRequests.get(dedupeKey) : undefined;
  if (existing) {
    return existing;
  }

  const deps = options?.deps;
  const bypassCircuit = Boolean(deps?.bypassCircuitBreaker);
  const primaryUrl = buildOpenMeteoForecastUrl(place.latitude, place.longitude);
  const ecmwfUrl = buildOpenMeteoForecastUrl(place.latitude, place.longitude, 'ecmwf_ifs025');
  const wttrUrl = `https://wttr.in/${place.latitude.toFixed(4)},${place.longitude.toFixed(4)}?format=j1`;

  const promise = (async () => {
    logDiagnostic(
      'weather',
      'info',
      `Konum verisi çekiliyor: ${place.latitude.toFixed(2)}, ${place.longitude.toFixed(2)} (${place.name})`
    );
    const requestStartedMs = Date.now();
    let lastErr: unknown = null;

    // Stage 1: Primary free API (Open-Meteo Best Match)
    if (bypassCircuit || !isEndpointCoolingDown('open-meteo-forecast')) {
      try {
        const json = await fetchJsonWithTimeoutAndRetry(primaryUrl, signal, deps);
        const bundle = validateAndParseForecast(json, place, 'Open-Meteo');
        bundle.transferLatencyMs = Math.max(1, Date.now() - requestStartedMs);
        markEndpointSuccess('open-meteo-forecast');
        logDiagnostic(
          'weather',
          'info',
          `Open-Meteo doğrulandı (${bundle.transferLatencyMs} ms): ${bundle.timezone}, ızgara ${bundle.providerLatitude.toFixed(2)},${bundle.providerLongitude.toFixed(2)}`
        );
        return bundle;
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        lastErr = err;
        markEndpointFailure('open-meteo-forecast');
        logDiagnostic(
          'weather',
          'warn',
          'Birincil Open-Meteo akışı yanıt vermedi; yedek modele geçiliyor.',
          err instanceof Error ? err.message : undefined
        );
      }
    }

    // Stage 2: Dedicated Open-Meteo ECMWF model endpoint fallback
    if (bypassCircuit || !isEndpointCoolingDown('open-meteo-ecmwf')) {
      try {
        const json = await fetchJsonWithTimeoutAndRetry(ecmwfUrl, signal, deps);
        const bundle = validateAndParseForecast(json, place, 'Open-Meteo ECMWF');
        bundle.transferLatencyMs = Math.max(1, Date.now() - requestStartedMs);
        bundle.usedFallback = true;
        bundle.fallbackReason = 'Birincil akış geciktiği için ECMWF model yedeği kullanıldı.';
        markEndpointSuccess('open-meteo-ecmwf');
        return bundle;
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        lastErr = err;
        markEndpointFailure('open-meteo-ecmwf');
      }
    }

    // Stage 3: Independent CORS-friendly free API fallback (wttr.in)
    if (bypassCircuit || !isEndpointCoolingDown('wttr-in')) {
      try {
        const json = await fetchJsonWithTimeoutAndRetry(wttrUrl, signal, deps);
        const bundle = validateAndParseWttrFallback(json, place);
        bundle.transferLatencyMs = Math.max(1, Date.now() - requestStartedMs);
        markEndpointSuccess('wttr-in');
        logDiagnostic(
          'weather',
          'info',
          `İkincil ücretsiz kaynak (wttr.in) doğrulandı (${bundle.transferLatencyMs} ms)`
        );
        return bundle;
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        lastErr = err;
        markEndpointFailure('wttr-in');
      }
    }

    // Stage 4: Optional smart stale cache fallback
    if (options?.allowStaleFallback) {
      const stale = readCachedWeather(place.id);
      if (stale) {
        return {
          ...stale,
          isStale: true,
          usedFallback: true,
          fallbackReason: 'Canlı servisler yanıt vermediği için son doğrulanan önbellek gösteriliyor.',
        };
      }
    }

    throw lastErr instanceof Error
      ? lastErr
      : new Error('Tüm ücretsiz hava durumu kaynakları şu an yanıt vermiyor.');
  })();

  if (useDedupe) {
    inFlightWeatherRequests.set(dedupeKey, promise);
  }
  try {
    return await promise;
  } finally {
    if (useDedupe && inFlightWeatherRequests.get(dedupeKey) === promise) {
      inFlightWeatherRequests.delete(dedupeKey);
    }
  }
}

export async function fetchSavedPlacesSnapshots(
  places: SavedPlace[],
  signal?: AbortSignal
): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  if (places.length === 0) return result;

  const missingOrStale: SavedPlace[] = [];
  for (const place of places) {
    const cached = readCachedWeather(place.id);
    if (cached) {
      result[place.id] = cached.current.temperature;
    }
    if (!isCacheFresh(cached)) {
      missingOrStale.push(place);
    }
  }

  if (missingOrStale.length === 0) return result;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return result;

  try {
    const lats = missingOrStale.map((p) => p.latitude).join(',');
    const lons = missingOrStale.map((p) => p.longitude).join(',');
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=temperature_2m&temperature_unit=celsius&timezone=auto`;

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });
    const timeoutId = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, { signal: controller.signal });
      globalThis.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onExternalAbort);
      if (!response.ok) return result;

      const payload = (await response.json()) as unknown;
      const rows = Array.isArray(payload) ? payload : [payload];
      rows.forEach((row, idx) => {
        const place = missingOrStale[idx];
        if (!place || !row || typeof row !== 'object') return;
        const cur = (row as Record<string, unknown>).current as Record<string, unknown> | undefined;
        const temp = cur ? toFiniteNumber(cur.temperature_2m) : null;
        if (temp !== null) {
          result[place.id] = temp;
        }
      });
    } catch (err) {
      globalThis.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onExternalAbort);
      if ((err as Error).name === 'AbortError') throw err;
    }
  } catch {
    // Keep cached values gracefully on network failure
  }

  return result;
}
