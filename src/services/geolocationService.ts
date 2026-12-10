import {
  ApproximateIpLocation,
  DeviceBrowserKind,
  DiagnosticLogEntry,
  GeolocationStatusState,
  ReverseGeocodeResult,
  SavedPlace,
  ValidatedGpsFix,
} from '../types/weather';

export const GPS_HIGH_ACCURACY_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 30000,
};

export const GPS_COARSE_FALLBACK_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 10000,
  maximumAge: 120000,
};

export const GPS_WATCH_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 20000,
  maximumAge: 30000,
};

export const GPS_OPTIONS = GPS_HIGH_ACCURACY_OPTIONS;

export const MOVEMENT_THRESHOLD_METERS = 1500; // Refetch only if moved > 1.5 km
export const COARSE_ACCURACY_THRESHOLD_METERS = 1000;
const REVERSE_GEOCODE_TIMEOUT_MS = 6000;
const IP_GEOLOCATION_TIMEOUT_MS = 6000;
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

/* ---------- Environment, Device Browser & Secure Context Helpers ---------- */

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

export function detectDeviceBrowserKind(): DeviceBrowserKind {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'other';
  }
  const ua = navigator.userAgent || '';
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;

  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1);

  if (isIOS) {
    return isStandalone ? 'ios_pwa' : 'ios_safari';
  }
  if (/Android/i.test(ua)) {
    return 'android_chrome';
  }
  if (/Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua)) {
    return 'desktop_safari';
  }
  if (/Chrome|Chromium|Edg/i.test(ua)) {
    return 'desktop_chrome';
  }
  return 'other';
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
      logDiagnostic('permission', 'info', 'Permissions API durumu: prompt (kullanıcı onayı bekleniyor)');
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

/**
 * Watches browser Permissions API changes + window focus/visibility transitions so
 * enabling location in mobile browser settings automatically triggers GPS recovery.
 */
export function subscribeGeolocationPermissionChanges(
  onStateChange: (nextState: GeolocationStatusState) => void
): () => void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return () => {};
  }

  let disposed = false;
  let permStatus: PermissionStatus | null = null;

  const recheck = async () => {
    if (disposed) return;
    const state = await inspectGeolocationState();
    if (!disposed) {
      onStateChange(state);
    }
  };

  const handlePermissionChange = () => {
    void recheck();
  };

  if (navigator.permissions?.query) {
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((status) => {
        if (disposed) return;
        permStatus = status;
        if (typeof status.addEventListener === 'function') {
          status.addEventListener('change', handlePermissionChange);
        } else {
          status.onchange = handlePermissionChange;
        }
      })
      .catch(() => {
        // Ignore Permissions API unavailability (e.g. older iOS Safari)
      });
  }

  const handleVisibilityOrFocus = () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    void recheck();
  };

  window.addEventListener('focus', handleVisibilityOrFocus);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
  }

  return () => {
    disposed = true;
    if (permStatus) {
      if (typeof permStatus.removeEventListener === 'function') {
        permStatus.removeEventListener('change', handlePermissionChange);
      } else {
        permStatus.onchange = null;
      }
    }
    window.removeEventListener('focus', handleVisibilityOrFocus);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    }
  };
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

/* ---------- Browser Geolocation API (Two-Stage Single & Resilient Watch) ---------- */

export type GpsStage = 'high_accuracy' | 'coarse_fallback';

export type GpsAcquireOutcome =
  | { status: 'granted'; fix: ValidatedGpsFix; stage: GpsStage }
  | {
      status: Exclude<GeolocationStatusState, 'granted' | 'not_requested'>;
      reason?: string;
    };

function classifyGeolocationError(
  err: Pick<GeolocationPositionError, 'code' | 'message'>,
  elapsedMs: number,
  embedded = isEmbeddedIframe()
): { status: Exclude<GeolocationStatusState, 'granted' | 'not_requested'>; reason: string } {
  const rawMsg = (err.message || '').toLowerCase();
  const policyBlocked =
    rawMsg.includes('permissions policy') ||
    rawMsg.includes('feature policy') ||
    rawMsg.includes('disabled in this document') ||
    rawMsg.includes('iframe') ||
    (embedded && err.code === 1 && elapsedMs < 120);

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

export interface GpsRequestDependencies {
  getCurrentPosition?: (
    success: PositionCallback,
    error: PositionErrorCallback,
    options: PositionOptions
  ) => void;
  isEmbedded?: boolean;
  onStageChange?: (stage: GpsStage) => void;
}

function queryPositionOnce(
  getCurrentPositionFn: (
    success: PositionCallback,
    error: PositionErrorCallback,
    options: PositionOptions
  ) => void,
  options: PositionOptions,
  embedded: boolean
): Promise<
  | { ok: true; fix: ValidatedGpsFix }
  | {
      ok: false;
      status: Exclude<GeolocationStatusState, 'granted' | 'not_requested'>;
      reason: string;
      code: number;
    }
> {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    getCurrentPositionFn(
      (pos) => {
        const fix = validateGpsPosition(pos);
        if (!fix) {
          resolve({
            ok: false,
            status: 'unavailable',
            reason: 'Invalid GPS coordinates returned',
            code: 2,
          });
          return;
        }
        resolve({ ok: true, fix });
      },
      (err) => {
        const elapsedMs = Date.now() - startedAt;
        const classified = classifyGeolocationError(err, elapsedMs, embedded);
        resolve({
          ok: false,
          status: classified.status,
          reason: classified.reason,
          code: err.code,
        });
      },
      options
    );
  });
}

export async function requestRealGpsPosition(
  deps?: GpsRequestDependencies
): Promise<GpsAcquireOutcome> {
  const hasNative =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.geolocation) &&
    typeof navigator.geolocation.getCurrentPosition === 'function';

  if (!deps?.getCurrentPosition) {
    if (!hasNative) {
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
  }

  const getCurrentPositionFn =
    deps?.getCurrentPosition ??
    ((s, e, o) => navigator.geolocation.getCurrentPosition(s, e, o));
  const embedded = deps?.isEmbedded ?? isEmbeddedIframe();

  // Stage 1: High-accuracy hardware GPS
  deps?.onStageChange?.('high_accuracy');
  logDiagnostic('gps', 'info', '1. Aşama: Yüksek doğruluklu GPS çağrılıyor (timeout=10s)');
  const primary = await queryPositionOnce(
    getCurrentPositionFn,
    GPS_HIGH_ACCURACY_OPTIONS,
    embedded
  );

  if (primary.ok) {
    logDiagnostic(
      'gps',
      'info',
      `GPS konumu alındı: ${primary.fix.latitude.toFixed(5)}, ${primary.fix.longitude.toFixed(5)} (±${primary.fix.accuracyMeters} m)`
    );
    return { status: 'granted', fix: primary.fix, stage: 'high_accuracy' };
  }

  logDiagnostic(
    'gps',
    'warn',
    `1. Aşama GPS yanıtı (${primary.status}, code=${primary.code})`,
    primary.reason
  );

  // Stage 2: Automatic coarse/network GPS fallback if hardware timed out or was unavailable indoors
  if (primary.status === 'timeout' || primary.status === 'unavailable') {
    deps?.onStageChange?.('coarse_fallback');
    logDiagnostic(
      'gps',
      'info',
      '2. Aşama: Düşük hassasiyetli (Wi-Fi/ağ destekli) GPS yedeği deneniyor…'
    );
    const fallback = await queryPositionOnce(
      getCurrentPositionFn,
      GPS_COARSE_FALLBACK_OPTIONS,
      embedded
    );

    if (fallback.ok) {
      logDiagnostic(
        'gps',
        'info',
        `Ağ destekli GPS konumu alındı: ${fallback.fix.latitude.toFixed(5)}, ${fallback.fix.longitude.toFixed(5)} (±${fallback.fix.accuracyMeters} m)`
      );
      return { status: 'granted', fix: fallback.fix, stage: 'coarse_fallback' };
    }

    logDiagnostic(
      'gps',
      'warn',
      `2. Aşama GPS yedeği başarısız (${fallback.status})`,
      fallback.reason
    );
    return { status: fallback.status, reason: fallback.reason };
  }

  return { status: primary.status, reason: primary.reason };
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

  logDiagnostic('watch', 'info', 'Canlı GPS takibi (watchPosition) başlatıldı.');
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
      // Keep watch alive across transient timeouts; only abort on permission/context blocks
      if (classified.status === 'timeout') {
        logDiagnostic('watch', 'info', 'watchPosition geçici zaman aşımı; izleme sürüyor.');
        return;
      }
      logDiagnostic('watch', 'warn', `watchPosition hatası (${classified.status})`, classified.reason);
      onError(classified.status, classified.reason);
    },
    GPS_WATCH_OPTIONS
  );

  return () => {
    navigator.geolocation.clearWatch(watchId);
    logDiagnostic('watch', 'info', 'Canlı GPS takibi durduruldu.');
  };
}

/* ---------- Optional Approximate IP Location Fallback (GeoJS -> IPWhois) ---------- */

export function parseGeoJsPayload(data: unknown): ApproximateIpLocation | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  const lat = Number(obj.latitude);
  const lon = Number(obj.longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180 ||
    (lat === 0 && lon === 0)
  ) {
    return null;
  }
  const city = typeof obj.city === 'string' ? obj.city.trim() : '';
  const region = typeof obj.region === 'string' ? obj.region.trim() : undefined;
  const country = typeof obj.country === 'string' ? obj.country.trim() : 'Ağ Konumu';
  const timezone = typeof obj.timezone === 'string' ? obj.timezone.trim() : undefined;
  return {
    latitude: lat,
    longitude: lon,
    city: city || region || formatCoordFallback(lat, lon),
    region,
    country,
    timezone,
    provider: 'GeoJS',
  };
}

export function parseIpWhoisPayload(data: unknown): ApproximateIpLocation | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  if (obj.success === false) return null;
  const lat = Number(obj.latitude);
  const lon = Number(obj.longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180 ||
    (lat === 0 && lon === 0)
  ) {
    return null;
  }
  const city = typeof obj.city === 'string' ? obj.city.trim() : '';
  const region = typeof obj.region === 'string' ? obj.region.trim() : undefined;
  const country = typeof obj.country === 'string' ? obj.country.trim() : 'Ağ Konumu';
  const tzObj = obj.timezone as Record<string, unknown> | undefined;
  const timezone = typeof tzObj?.id === 'string' ? tzObj.id.trim() : undefined;
  return {
    latitude: lat,
    longitude: lon,
    city: city || region || formatCoordFallback(lat, lon),
    region,
    country,
    timezone,
    provider: 'IPWhois',
  };
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<unknown> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onAbort, { once: true });
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

export async function fetchApproximateIpLocation(
  externalSignal?: AbortSignal
): Promise<ApproximateIpLocation | null> {
  logDiagnostic('geocode', 'info', 'Yaklaşık ağ (IP) konumu GeoJS üzerinden sorgulanıyor…');
  try {
    const geoJsJson = await fetchJsonWithTimeout(
      'https://get.geojs.io/v1/ip/geo.json',
      IP_GEOLOCATION_TIMEOUT_MS,
      externalSignal
    );
    const parsedGeoJs = parseGeoJsPayload(geoJsJson);
    if (parsedGeoJs) {
      logDiagnostic(
        'geocode',
        'info',
        `GeoJS yaklaşık konumu alındı: ${parsedGeoJs.city} (${parsedGeoJs.country})`
      );
      return parsedGeoJs;
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError' && externalSignal?.aborted) {
      return null;
    }
  }

  logDiagnostic('geocode', 'info', 'GeoJS yanıt vermedi; IPWhois yedeği deneniyor…');
  try {
    const ipWhoisJson = await fetchJsonWithTimeout(
      'https://ipwho.is/',
      IP_GEOLOCATION_TIMEOUT_MS,
      externalSignal
    );
    const parsedIpWhois = parseIpWhoisPayload(ipWhoisJson);
    if (parsedIpWhois) {
      logDiagnostic(
        'geocode',
        'info',
        `IPWhois yaklaşık konumu alındı: ${parsedIpWhois.city} (${parsedIpWhois.country})`
      );
      return parsedIpWhois;
    }
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      logDiagnostic(
        'geocode',
        'warn',
        'Ağ (IP) konumu alınamadı.',
        err instanceof Error ? err.message : undefined
      );
    }
  }

  return null;
}

export function buildIpSavedPlace(approx: ApproximateIpLocation): SavedPlace {
  return {
    id: 'approx-ip-location',
    name: approx.city,
    admin1: approx.region && approx.region !== approx.city ? approx.region : undefined,
    country: approx.country,
    latitude: approx.latitude,
    longitude: approx.longitude,
    timezone: approx.timezone,
    isGeolocated: false,
    locationSource: 'ip',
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
    locationSource: 'gps',
    gpsAccuracyMeters: fix.accuracyMeters,
    gpsTimestampMs: fix.timestampMs,
  };
}
