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
} from '../types/weather';

import { logDiagnostic } from './geolocationService';

const SAVED_PLACES_KEY = 'alder_sky_saved_places_v3';
const ACTIVE_PLACE_ID_KEY = 'alder_sky_active_place_v2';
const UNIT_PREF_KEY = 'alder_sky_unit_v1';
const WEATHER_CACHE_KEY = 'alder_sky_weather_cache_v4';

export const CACHE_FRESH_MS = 12 * 60 * 1000; // 12 dakika TTL
const REQUEST_TIMEOUT_MS = 8000; // İstek başına 8 saniye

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
    throw new Error(`Missing or invalid "${fieldName}" in weather response.`);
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
  externalSignal?: AbortSignal
): Promise<Record<string, unknown>> {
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
    }, REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, { signal: attemptController.signal });
      globalThis.clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (!response.ok) {
        const retryableStatus = response.status >= 500 || response.status === 429;
        const err = new Error(`Weather request failed (${response.status}).`);
        if (retryableStatus && attempt === 0) {
          lastError = err;
          await sleep(450, externalSignal);
          continue;
        }
        throw err;
      }

      const json = (await response.json()) as unknown;
      if (!json || typeof json !== 'object') {
        throw new Error('Unexpected response shape from weather service.');
      }
      return json as Record<string, unknown>;
    } catch (err) {
      globalThis.clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (externalSignal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      lastError = timedOut
        ? new Error('Request timed out after 8 seconds.')
        : err;

      if (attempt === 0) {
        await sleep(450, externalSignal);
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

export function readCachedWeather(placeId: string): WeatherBundle | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, WeatherBundle>;
    const entry = map[placeId];
    if (
      !entry ||
      entry.source !== 'Open-Meteo' ||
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

function validateAndParseForecast(
  data: Record<string, unknown>,
  place: SavedPlace
): WeatherBundle {
  const providerLat = requireFiniteNumber(data.latitude, 'latitude');
  const providerLon = requireFiniteNumber(data.longitude, 'longitude');
  if (
    providerLat < -90 ||
    providerLat > 90 ||
    providerLon < -180 ||
    providerLon > 180
  ) {
    throw new Error('Open-Meteo returned out-of-range coordinates.');
  }
  const latDiff = Math.abs(providerLat - place.latitude);
  const rawLonDiff = Math.abs(providerLon - place.longitude);
  const lonDiff = Math.min(rawLonDiff, 360 - rawLonDiff);
  if (latDiff > 2.0 || lonDiff > 2.5) {
    throw new Error('Open-Meteo returned coordinates mismatched with the requested location.');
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
    source: 'Open-Meteo',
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
  };
}

export async function fetchAirQualitySummary(
  latitude: number,
  longitude: number,
  signal?: AbortSignal
): Promise<AirQualitySummary | null> {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'european_aqi,pm2_5,pm10',
    timezone: 'auto',
  });
  const url = `https://air-quality-api.open-meteo.com/v1/air-quality?${params.toString()}`;

  try {
    const data = await fetchJsonWithTimeoutAndRetry(url, signal);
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
    logDiagnostic('weather', 'warn', 'Open-Meteo hava kalitesi (AQI) verisi alınamadı.');
    return null;
  }
}

export async function fetchWeatherForPlace(
  place: SavedPlace,
  signal?: AbortSignal,
  bypassDedupe = false
): Promise<WeatherBundle> {
  if (
    !Number.isFinite(place.latitude) ||
    place.latitude < -90 ||
    place.latitude > 90 ||
    !Number.isFinite(place.longitude) ||
    place.longitude < -180 ||
    place.longitude > 180
  ) {
    throw new Error('Invalid location coordinates for weather request.');
  }

  const dedupeKey = `${place.latitude.toFixed(5)},${place.longitude.toFixed(5)}`;
  const existing = !bypassDedupe && !signal ? inFlightWeatherRequests.get(dedupeKey) : undefined;
  if (existing) {
    return existing;
  }

  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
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

  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;

  const promise = (async () => {
    logDiagnostic(
      'weather',
      'info',
      `Open-Meteo isteği gönderiliyor: ${place.latitude.toFixed(2)}, ${place.longitude.toFixed(2)} (${place.name})`
    );
    const requestStartedMs = Date.now();
    const [forecastResult, aqiResult] = await Promise.allSettled([
      fetchJsonWithTimeoutAndRetry(url, signal),
      fetchAirQualitySummary(place.latitude, place.longitude, signal),
    ]);

    if (forecastResult.status === 'rejected') {
      throw forecastResult.reason;
    }

    const bundle = validateAndParseForecast(forecastResult.value, place);
    bundle.transferLatencyMs = Math.max(1, Date.now() - requestStartedMs);
    bundle.airQuality = aqiResult.status === 'fulfilled' ? aqiResult.value : null;

    logDiagnostic(
      'weather',
      'info',
      `Open-Meteo doğrulandı (${bundle.transferLatencyMs} ms): ${bundle.timezone}, ızgara ${bundle.providerLatitude.toFixed(2)},${bundle.providerLongitude.toFixed(2)}`
    );
    return bundle;
  })();

  if (!bypassDedupe && !signal) {
    inFlightWeatherRequests.set(dedupeKey, promise);
  }
  try {
    return await promise;
  } finally {
    if (inFlightWeatherRequests.get(dedupeKey) === promise) {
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
