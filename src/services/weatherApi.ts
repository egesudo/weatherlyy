import {
  AtmosphereTheme,
  DailyForecast,
  HourlyPoint,
  PlaceSearchResult,
  SavedPlace,
  TemperatureUnit,
  WeatherArchetype,
  WeatherBundle,
} from '../types/weather';

const SAVED_PLACES_KEY = 'alder_sky_saved_places_v2';
const ACTIVE_PLACE_ID_KEY = 'alder_sky_active_place_v1';
const UNIT_PREF_KEY = 'alder_sky_unit_v1';
const WEATHER_CACHE_KEY = 'alder_sky_weather_cache_v2';
const GEO_VISITED_KEY = 'alder_sky_geo_checked_v1';

export const CACHE_FRESH_MS = 10 * 60 * 1000; // 10 dakika
const REQUEST_TIMEOUT_MS = 8000; // İstek başına 8 saniye

export const DEFAULT_PLACES: SavedPlace[] = [
  {
    id: 'kyoto-jp',
    name: 'Kyoto',
    admin1: 'Kyoto',
    country: 'Japonya',
    latitude: 35.0116,
    longitude: 135.7681,
    elevation: 50,
    timezone: 'Asia/Tokyo',
  },
  {
    id: 'edinburgh-gb',
    name: 'Edinburgh',
    admin1: 'İskoçya',
    country: 'Birleşik Krallık',
    latitude: 55.9533,
    longitude: -3.1883,
    elevation: 47,
    timezone: 'Europe/London',
  },
  {
    id: 'lisbon-pt',
    name: 'Lizbon',
    admin1: 'Lizbon',
    country: 'Portekiz',
    latitude: 38.7223,
    longitude: -9.1393,
    elevation: 20,
    timezone: 'Europe/Lisbon',
  },
  {
    id: 'reykjavik-is',
    name: 'Reykjavik',
    admin1: 'Başkent Bölgesi',
    country: 'İzlanda',
    latitude: 64.1466,
    longitude: -21.9426,
    elevation: 14,
    timezone: 'Atlantic/Reykjavik',
  },
];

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
    if (!raw) return DEFAULT_PLACES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter(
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
      if (valid.length > 0) {
        return valid;
      }
    }
  } catch {
    // Fallback to curated defaults
  }
  return DEFAULT_PLACES;
}

export function persistSavedPlaces(places: SavedPlace[]): void {
  try {
    localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(places));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadActivePlaceId(places: SavedPlace[]): string {
  try {
    const stored = localStorage.getItem(ACTIVE_PLACE_ID_KEY);
    if (stored && places.some((p) => p.id === stored)) {
      return stored;
    }
  } catch {
    // Ignore
  }
  return places[0]?.id ?? DEFAULT_PLACES[0].id;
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
      typeof entry.fetchedAt !== 'number' ||
      !Number.isFinite(entry.fetchedAt) ||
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

export function hasAttemptedInitialGeo(): boolean {
  try {
    return localStorage.getItem(GEO_VISITED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markInitialGeoAttempted(): void {
  try {
    localStorage.setItem(GEO_VISITED_KEY, '1');
  } catch {
    // Ignore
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

export function formatCoordinates(lat: number, lon: number): string {
  const latLabel = `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'K' : 'G'}`;
  const lonLabel = `${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'D' : 'B'}`;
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

/* ---------- Browser Geolocation & Permission Handling ---------- */

export type GeolocationPermissionState = 'granted' | 'prompt' | 'denied' | 'unknown';

export async function getGeolocationPermissionState(): Promise<GeolocationPermissionState> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unknown';
  }
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    if (status.state === 'granted' || status.state === 'prompt' || status.state === 'denied') {
      return status.state;
    }
  } catch {
    // Some browsers throw for permissions query
  }
  return 'unknown';
}

export type GeolocationOutcome =
  | { status: 'granted'; place: SavedPlace }
  | { status: 'denied' }
  | { status: 'unavailable' };

export function requestCurrentLocation(): Promise<GeolocationOutcome> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({ status: 'unavailable' });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        const altitude = toFiniteNumber(pos.coords.altitude);
        resolve({
          status: 'granted',
          place: {
            id: 'current-location',
            name: 'Algılanan Konum',
            admin1: formatCoordinates(lat, lon),
            country: 'Bölgesel tahmin ağı',
            latitude: lat,
            longitude: lon,
            elevation: altitude !== null ? Math.round(altitude) : null,
            isGeolocated: true,
          },
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({ status: 'denied' });
        } else {
          resolve({ status: 'unavailable' });
        }
      },
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 300000,
      }
    );
  });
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

  const currentTime = typeof currentRaw.time === 'string' ? currentRaw.time : String(hourlyRaw.time[0]);
  const currentTemp = requireFiniteNumber(currentRaw.temperature_2m, 'current.temperature_2m');
  const currentCode = toFiniteNumber(currentRaw.weather_code) ?? 0;
  const isDayVal = toFiniteNumber(currentRaw.is_day);

  const dailyTimes = dailyRaw.time as unknown[];
  const dailyCodes = Array.isArray(dailyRaw.weather_code) ? dailyRaw.weather_code : [];
  const dailyMax = Array.isArray(dailyRaw.temperature_2m_max) ? dailyRaw.temperature_2m_max : [];
  const dailyMin = Array.isArray(dailyRaw.temperature_2m_min) ? dailyRaw.temperature_2m_min : [];
  const dailyPrecipProb = Array.isArray(dailyRaw.precipitation_probability_max)
    ? dailyRaw.precipitation_probability_max
    : [];
  const dailyPrecipSum = Array.isArray(dailyRaw.precipitation_sum) ? dailyRaw.precipitation_sum : [];
  const dailySunrise = Array.isArray(dailyRaw.sunrise) ? dailyRaw.sunrise : [];
  const dailySunset = Array.isArray(dailyRaw.sunset) ? dailyRaw.sunset : [];
  const dailyUv = Array.isArray(dailyRaw.uv_index_max) ? dailyRaw.uv_index_max : [];
  const dailyWind = Array.isArray(dailyRaw.wind_speed_10m_max) ? dailyRaw.wind_speed_10m_max : [];

  const daily: DailyForecast[] = [];
  for (let idx = 0; idx < dailyTimes.length; idx++) {
    const rawDate = dailyTimes[idx];
    const dateStr = typeof rawDate === 'string' ? rawDate : '';
    const tMax = toFiniteNumber(dailyMax[idx]);
    const tMin = toFiniteNumber(dailyMin[idx]);
    if (!dateStr || tMax === null || tMin === null) continue;

    const [y, m, d] = dateStr.split('-').map(Number);
    const utcDate = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    const dayShort =
      idx === 0
        ? 'Bugün'
        : new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' }).format(utcDate);
    const dayFull =
      idx === 0
        ? 'Bugün'
        : new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' }).format(utcDate);
    const dateLabel = new Intl.DateTimeFormat('tr-TR', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(utcDate);

    const rawSunrise = dailySunrise[idx];
    const rawSunset = dailySunset[idx];

    daily.push({
      dateIso: dateStr,
      dayShort,
      dayFull,
      dateLabel,
      weatherCode: toFiniteNumber(dailyCodes[idx]) ?? 0,
      tempMax: tMax,
      tempMin: tMin,
      precipitationProbMax: toFiniteNumber(dailyPrecipProb[idx]),
      precipitationSum: toFiniteNumber(dailyPrecipSum[idx]),
      sunriseIso: typeof rawSunrise === 'string' ? rawSunrise : null,
      sunsetIso: typeof rawSunset === 'string' ? rawSunset : null,
      uvIndexMax: toFiniteNumber(dailyUv[idx]),
      windSpeedMax: toFiniteNumber(dailyWind[idx]),
    });
  }

  if (daily.length === 0) {
    throw new Error('Günlük tahminde geçerli veri bulunamadı.');
  }

  const hourlyTimes = hourlyRaw.time as unknown[];
  const hourlyTemps = Array.isArray(hourlyRaw.temperature_2m) ? hourlyRaw.temperature_2m : [];
  const hourlyApparent = Array.isArray(hourlyRaw.apparent_temperature)
    ? hourlyRaw.apparent_temperature
    : [];
  const hourlyPrecipProb = Array.isArray(hourlyRaw.precipitation_probability)
    ? hourlyRaw.precipitation_probability
    : [];
  const hourlyPrecip = Array.isArray(hourlyRaw.precipitation) ? hourlyRaw.precipitation : [];
  const hourlyCodes = Array.isArray(hourlyRaw.weather_code) ? hourlyRaw.weather_code : [];
  const hourlyWinds = Array.isArray(hourlyRaw.wind_speed_10m) ? hourlyRaw.wind_speed_10m : [];

  const currentHourPrefix = currentTime.slice(0, 13);
  let startIdx = hourlyTimes.findIndex(
    (t) => typeof t === 'string' && t.startsWith(currentHourPrefix)
  );
  if (startIdx < 0) startIdx = 0;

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
      precipitationProbability: toFiniteNumber(hourlyPrecipProb[i]),
      precipitation: toFiniteNumber(hourlyPrecip[i]),
      weatherCode: toFiniteNumber(hourlyCodes[i]) ?? currentCode,
      windSpeed: toFiniteNumber(hourlyWinds[i]),
      isDay: isHourInDaylight(iso, daily),
    });
  }

  return {
    place: {
      ...place,
      elevation: gridElevation,
      timezone,
    },
    timezone,
    utcOffsetSeconds,
    elevation: gridElevation,
    current: {
      temperature: currentTemp,
      apparentTemperature: toFiniteNumber(currentRaw.apparent_temperature),
      humidity: toFiniteNumber(currentRaw.relative_humidity_2m),
      precipitation: toFiniteNumber(currentRaw.precipitation),
      rain: toFiniteNumber(currentRaw.rain),
      weatherCode: currentCode,
      windSpeed: toFiniteNumber(currentRaw.wind_speed_10m),
      windDirection: toFiniteNumber(currentRaw.wind_direction_10m),
      windGusts: toFiniteNumber(currentRaw.wind_gusts_10m),
      isDay: isDayVal === null ? true : isDayVal === 1,
      timeIso: currentTime,
    },
    hourly,
    daily,
    fetchedAt: Date.now(),
  };
}

export async function fetchWeatherForPlace(
  place: SavedPlace,
  signal?: AbortSignal,
  bypassDedupe = false
): Promise<WeatherBundle> {
  const dedupeKey = `${place.latitude.toFixed(4)},${place.longitude.toFixed(4)}`;
  const existing = !bypassDedupe && !signal ? inFlightWeatherRequests.get(dedupeKey) : undefined;
  if (existing) {
    return existing;
  }

  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: [
      'temperature_2m',
      'apparent_temperature',
      'relative_humidity_2m',
      'precipitation',
      'rain',
      'weather_code',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m',
      'is_day',
    ].join(','),
    hourly: [
      'temperature_2m',
      'apparent_temperature',
      'precipitation_probability',
      'precipitation',
      'weather_code',
      'wind_speed_10m',
    ].join(','),
    daily: [
      'weather_code',
      'temperature_2m_max',
      'temperature_2m_min',
      'precipitation_probability_max',
      'precipitation_sum',
      'sunrise',
      'sunset',
      'uv_index_max',
      'wind_speed_10m_max',
    ].join(','),
    temperature_unit: 'celsius',
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
    timezone: 'auto',
    forecast_days: '7',
  });

  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;

  const promise = (async () => {
    const data = await fetchJsonWithTimeoutAndRetry(url, signal);
    return validateAndParseForecast(data, place);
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

export async function fetchQuickCurrentSnapshot(
  place: SavedPlace,
  signal?: AbortSignal
): Promise<{ temperature: number; weatherCode: number; isDay: boolean } | null> {
  const cached = readCachedWeather(place.id);
  if (isCacheFresh(cached)) {
    return {
      temperature: cached!.current.temperature,
      weatherCode: cached!.current.weatherCode,
      isDay: cached!.current.isDay,
    };
  }

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,weather_code,is_day&temperature_unit=celsius&timezone=auto`;
    const data = await fetchJsonWithTimeoutAndRetry(url, signal);
    const cur = data.current as Record<string, unknown> | undefined;
    if (!cur) return null;
    const temp = toFiniteNumber(cur.temperature_2m);
    if (temp === null) return null;
    return {
      temperature: temp,
      weatherCode: toFiniteNumber(cur.weather_code) ?? 0,
      isDay: (toFiniteNumber(cur.is_day) ?? 1) === 1,
    };
  } catch {
    return cached
      ? {
          temperature: cached.current.temperature,
          weatherCode: cached.current.weatherCode,
          isDay: cached.current.isDay,
        }
      : null;
  }
}
