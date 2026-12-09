import {
  DiagnosticLogEntry,
  GeolocationStatusState,
  ReverseGeocodeResult,
  SavedPlace,
  ValidatedGpsFix,
} from '../types/weather';

export const GPS_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15000,
  maximumAge: 30000,
};

export const MOVEMENT_THRESHOLD_METERS = 1500; // Refetch only if moved > 1.5 km
export const COARSE_ACCURACY_THRESHOLD_METERS = 1000;
const REVERSE_GEOCODE_TIMEOUT_MS = 6000;
const MAX_DIAGNOSTIC_ENTRIES = 60;

/* ---------- Diagnostic Logger (Development Inspection) ---------- */

const diagnosticEntries: DiagnosticLogEntry[] = [];
const diagnosticListeners = new Set<() => void>();

export function logDiagnostic(
  category: DiagnosticLogEntry['category'],
  level: DiagnosticLogEntry['level'],
  message: string,
  details?: string
): void {
  const entry: DiagnosticLogEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestampMs: Date.now(),
    category,
    level,
    message,
    details,
  };
  diagnosticEntries.unshift(entry);
  if (diagnosticEntries.length > MAX_DIAGNOSTIC_ENTRIES) {
    diagnosticEntries.length = MAX_DIAGNOSTIC_ENTRIES;
  }
  diagnosticListeners.forEach((cb) => cb());
}

export function getDiagnosticLogSnapshot(): DiagnosticLogEntry[] {
  return diagnosticEntries.slice();
}

export function clearDiagnosticLog(): void {
  diagnosticEntries.length = 0;
  diagnosticListeners.forEach((cb) => cb());
}

export function subscribeDiagnosticLog(listener: () => void): () => void {
  diagnosticListeners.add(listener);
  return () => {
    diagnosticListeners.delete(listener);
  };
}

/* ---------- Environment & Secure Context Helpers ---------- */

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isSecureLocationContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const host = window.location?.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function isPermissionsPolicyDenyingGeolocation(): boolean {
  if (typeof document === 'undefined') return false;
  const docWithPolicy = document as unknown as {
    permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
    featurePolicy?: { allowsFeature?: (feature: string) => boolean };
  };
  try {
    if (docWithPolicy.permissionsPolicy?.allowsFeature) {
      return !docWithPolicy.permissionsPolicy.allowsFeature('geolocation');
    }
    if (docWithPolicy.featurePolicy?.allowsFeature) {
      return !docWithPolicy.featurePolicy.allowsFeature('geolocation');
    }
  } catch {
    // Policy inspection unavailable in this browser
  }
  return false;
}

export async function inspectGeolocationState(): Promise<GeolocationStatusState> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator) || !navigator.geolocation) {
    logDiagnostic('permission', 'warn', 'Tarayıcı Geolocation API desteklemiyor.');
    return 'unsupported';
  }

  if (!isSecureLocationContext()) {
    logDiagnostic(
      'permission',
      'warn',
      'Güvenli bağlam (HTTPS/localhost) bulunamadı.',
      typeof window !== 'undefined' ? window.location.origin : undefined
    );
    return 'insecure_context';
  }

  if (isPermissionsPolicyDenyingGeolocation()) {
    logDiagnostic(
      'permission',
      'warn',
      'Belge Permissions-Policy konum erişimini engelliyor.',
      isEmbeddedIframe() ? 'embedded_iframe' : 'top_level'
    );
    return isEmbeddedIframe() ? 'embedded_blocked' : 'denied';
  }

  if (navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      if (status.state === 'granted') {
        logDiagnostic('permission', 'info', 'Permissions API durumu: granted');
        return 'granted';
      }
      if (status.state === 'denied') {
        const embedded = isEmbeddedIframe();
        logDiagnostic(
          'permission',
          'warn',
          `Permissions API durumu: denied (${embedded ? 'iframe içinde' : 'üst pencere'})`
        );
        return embedded ? 'embedded_blocked' : 'denied';
      }
      logDiagnostic('permission', 'info', 'Permissions API durumu: prompt (henüz izin istenmedi)');
      return 'not_requested';
    } catch (err) {
      logDiagnostic(
        'permission',
        'info',
        'Permissions API sorgusu desteklenmiyor; kullanıcı etkileşimi beklenecek.',
        err instanceof Error ? err.message : undefined
      );
    }
  }

  return 'not_requested';
}

/* ---------- Coordinate & Movement Validation ---------- */

export function validateGpsPosition(pos: GeolocationPosition): ValidatedGpsFix | null {
  if (!pos || !pos.coords) return null;
  const { latitude, longitude, accuracy, altitude } = pos.coords;
  const timestamp = pos.timestamp;

  if (
    typeof latitude !== 'number' ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90
  ) {
    return null;
  }
  if (
    typeof longitude !== 'number' ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }
  if (typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0) {
    return null;
  }
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
    return null;
  }

  const validAltitude =
    typeof altitude === 'number' && Number.isFinite(altitude) ? Math.round(altitude) : null;

  return {
    latitude,
    longitude,
    accuracyMeters: Math.round(accuracy),
    altitudeMeters: validAltitude,
    timestampMs: timestamp,
    isCoarsePrecision: accuracy > COARSE_ACCURACY_THRESHOLD_METERS,
  };
}

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function shouldAcceptWatchUpdate(
  previousFix: ValidatedGpsFix | null,
  nextFix: ValidatedGpsFix
): { accept: boolean; distanceMeters: number } {
  if (!previousFix) {
    return { accept: true, distanceMeters: 0 };
  }

  const distanceMeters = haversineDistanceMeters(
    previousFix.latitude,
    previousFix.longitude,
    nextFix.latitude,
    nextFix.longitude
  );

  // Ignore sudden wildly inaccurate jumps whose error radius swallows the previous fix
  if (
    nextFix.accuracyMeters > Math.max(previousFix.accuracyMeters * 4, 800) &&
    distanceMeters < nextFix.accuracyMeters
  ) {
    return { accept: false, distanceMeters };
  }

  if (distanceMeters > MOVEMENT_THRESHOLD_METERS) {
    return { accept: true, distanceMeters };
  }

  // Upgrade coarse initial fix to precise GPS lock if position differs noticeably
  if (
    previousFix.isCoarsePrecision &&
    !nextFix.isCoarsePrecision &&
    distanceMeters >= 500
  ) {
    return { accept: true, distanceMeters };
  }

  return { accept: false, distanceMeters };
}

/* ---------- Browser Geolocation API (Single & Watch) ---------- */

export type GpsAcquireOutcome =
  | { status: 'granted'; fix: ValidatedGpsFix }
  | {
      status: Exclude<GeolocationStatusState, 'granted' | 'not_requested'>;
      reason?: string;
    };

function classifyGeolocationError(
  err: GeolocationPositionError,
  elapsedMs: number
): { status: Exclude<GeolocationStatusState, 'granted' | 'not_requested'>; reason: string } {
  const rawMsg = (err.message || '').toLowerCase();
  const policyBlocked =
    rawMsg.includes('permissions policy') ||
    rawMsg.includes('feature policy') ||
    rawMsg.includes('disabled in this document') ||
    rawMsg.includes('iframe') ||
    (isEmbeddedIframe() && err.code === 1 && elapsedMs < 120);

  if (policyBlocked) {
    return { status: 'embedded_blocked', reason: err.message || 'Embedded iframe blocked GPS' };
  }
  if (err.code === 1) {
    return { status: 'denied', reason: err.message || 'Permission denied' };
  }
  if (err.code === 3) {
    return { status: 'timeout', reason: err.message || 'Geolocation timeout' };
  }
  return { status: 'unavailable', reason: err.message || 'Position unavailable' };
}

export async function requestRealGpsPosition(): Promise<GpsAcquireOutcome> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { status: 'unsupported', reason: 'Geolocation API missing' };
  }
  if (!isSecureLocationContext()) {
    return { status: 'insecure_context', reason: 'Insecure origin (HTTPS required)' };
  }
  if (isPermissionsPolicyDenyingGeolocation()) {
    return {
      status: isEmbeddedIframe() ? 'embedded_blocked' : 'denied',
      reason: 'Blocked by Permissions-Policy',
    };
  }

  const startedAt = Date.now();
  logDiagnostic('gps', 'info', 'getCurrentPosition çağrılıyor (highAccuracy=true, timeout=15s)');

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const fix = validateGpsPosition(pos);
        if (!fix) {
          logDiagnostic('gps', 'error', 'Alınan GPS verisi doğrulamadan geçemedi.');
          resolve({ status: 'unavailable', reason: 'Invalid GPS coordinates returned' });
          return;
        }
        logDiagnostic(
          'gps',
          'info',
          `GPS konumu alındı: ${fix.latitude.toFixed(5)}, ${fix.longitude.toFixed(5)} (±${fix.accuracyMeters} m)`
        );
        resolve({ status: 'granted', fix });
      },
      (err) => {
        const elapsedMs = Date.now() - startedAt;
        const classified = classifyGeolocationError(err, elapsedMs);
        logDiagnostic(
          'gps',
          'warn',
          `GPS hatası (${classified.status}, code=${err.code}, ${elapsedMs}ms)`,
          classified.reason
        );
        resolve(classified);
      },
      GPS_OPTIONS
    );
  });
}

export function startGpsWatch(
  onFix: (fix: ValidatedGpsFix) => void,
  onError: (status: Exclude<GeolocationStatusState, 'granted' | 'not_requested'>, reason: string) => void
): () => void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onError('unsupported', 'Geolocation API missing');
    return () => {};
  }
  if (!isSecureLocationContext()) {
    onError('insecure_context', 'Insecure context');
    return () => {};
  }

  logDiagnostic('watch', 'info', 'watchPosition başlatıldı.');
  const startedAt = Date.now();
  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const fix = validateGpsPosition(pos);
      if (!fix) {
        logDiagnostic('watch', 'warn', 'watchPosition geçersiz koordinat döndürdü; atlandı.');
        return;
      }
      onFix(fix);
    },
    (err) => {
      const elapsedMs = Date.now() - startedAt;
      const classified = classifyGeolocationError(err, elapsedMs);
      logDiagnostic('watch', 'warn', `watchPosition hatası (${classified.status})`, classified.reason);
      onError(classified.status, classified.reason);
    },
    GPS_OPTIONS
  );

  return () => {
    navigator.geolocation.clearWatch(watchId);
    logDiagnostic('watch', 'info', 'watchPosition durduruldu.');
  };
}

/* ---------- BigDataCloud Turkish Reverse Geocoding ---------- */

function formatCoordFallback(lat: number, lon: number): string {
  const latLabel = `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'K' : 'G'}`;
  const lonLabel = `${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'D' : 'B'}`;
  return `${latLabel}, ${lonLabel}`;
}

export async function reverseGeocodeCoordinates(
  latitude: number,
  longitude: number,
  isCoarsePrecision: boolean,
  externalSignal?: AbortSignal
): Promise<ReverseGeocodeResult | null> {
  const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
    String(latitude)
  )}&longitude=${encodeURIComponent(String(longitude))}&localityLanguage=tr`;

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onAbort, { once: true });
  const timeoutId = globalThis.setTimeout(() => controller.abort(), REVERSE_GEOCODE_TIMEOUT_MS);

  try {
    const res = await fetch(url, { signal: controller.signal });
    globalThis.clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onAbort);

    if (!res.ok) {
      logDiagnostic('geocode', 'warn', `Ters coğrafi kodlama HTTP ${res.status} döndürdü.`);
      return null;
    }

    const data = (await res.json()) as Record<string, unknown>;
    if (!data || typeof data !== 'object') return null;

    const country = typeof data.countryName === 'string' ? data.countryName.trim() : '';
    const subdivision =
      typeof data.principalSubdivision === 'string' ? data.principalSubdivision.trim() : '';
    const rawCity = typeof data.city === 'string' ? data.city.trim() : '';
    const rawLocality = typeof data.locality === 'string' ? data.locality.trim() : '';

    // Inspect administrative hierarchy from BigDataCloud to extract district when present
    let adminDistrict = '';
    const localityInfo = data.localityInfo as Record<string, unknown> | undefined;
    if (localityInfo && Array.isArray(localityInfo.administrative)) {
      const admins = localityInfo.administrative.filter(
        (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
      );
      const districtCandidate = admins.find((a) => {
        const lvl = typeof a.adminLevel === 'number' ? a.adminLevel : 0;
        const n = typeof a.name === 'string' ? a.name.trim() : '';
        return (lvl === 6 || lvl === 7 || lvl === 8) && n && n !== rawCity && n !== country;
      });
      if (districtCandidate && typeof districtCandidate.name === 'string') {
        adminDistrict = districtCandidate.name.trim();
      }
    }

    const city = rawCity || subdivision || '';
    const district =
      adminDistrict || (rawLocality && rawLocality !== city ? rawLocality : undefined);
    // Respect GPS accuracy rule: do not claim neighborhood-level locality when accuracy is coarse (> 1000 m)
    const locality =
      !isCoarsePrecision && rawLocality && rawLocality !== district && rawLocality !== city
        ? rawLocality
        : undefined;

    const displayName =
      district && city && district !== city
        ? `${district}, ${city}`
        : city || district || formatCoordFallback(latitude, longitude);

    logDiagnostic(
      'geocode',
      'info',
      `Ters coğrafi kodlama başarılı: ${displayName}${country ? ` (${country})` : ''}`
    );

    return {
      country,
      city,
      district,
      locality,
      displayName,
      provider: 'BigDataCloud',
    };
  } catch (err) {
    globalThis.clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onAbort);
    if ((err as Error).name !== 'AbortError') {
      logDiagnostic(
        'geocode',
        'warn',
        'Ters coğrafi kodlama yanıtı alınamadı; ham koordinatlar korunuyor.',
        err instanceof Error ? err.message : undefined
      );
    }
    return null;
  }
}

export function buildGpsSavedPlace(
  fix: ValidatedGpsFix,
  resolved: ReverseGeocodeResult | null
): SavedPlace {
  const coordLabel = formatCoordFallback(fix.latitude, fix.longitude);
  const name = resolved?.displayName || coordLabel;
  const admin1 =
    resolved?.locality && !name.includes(resolved.locality)
      ? resolved.locality
      : resolved?.city && !name.includes(resolved.city)
        ? resolved.city
        : undefined;
  const country = resolved?.country || 'GPS Koordinatları';

  return {
    id: 'current-location',
    name,
    admin1,
    district: resolved?.district,
    locality: resolved?.locality,
    country,
    latitude: fix.latitude,
    longitude: fix.longitude,
    elevation: fix.altitudeMeters,
    isGeolocated: true,
    gpsAccuracyMeters: fix.accuracyMeters,
    gpsTimestampMs: fix.timestampMs,
  };
}
