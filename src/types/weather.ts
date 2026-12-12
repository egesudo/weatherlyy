export type TemperatureUnit = 'C' | 'F';

export type WeatherArchetype =
  | 'clear'
  | 'partlyCloudy'
  | 'overcast'
  | 'rain'
  | 'storm'
  | 'snow'
  | 'mist'
  | 'night';

export type GeolocationStatusState =
  | 'not_requested'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'timeout'
  | 'unsupported'
  | 'insecure_context'
  | 'embedded_blocked';

export type LocationSourceKind = 'gps' | 'ip' | 'search';

export type DeviceBrowserKind =
  | 'ios_pwa'
  | 'ios_safari'
  | 'android_chrome'
  | 'desktop_chrome'
  | 'desktop_safari'
  | 'other';

export interface ApproximateIpLocation {
  latitude: number;
  longitude: number;
  city: string;
  region?: string;
  country: string;
  timezone?: string;
  provider: 'GeoJS' | 'IPWhois';
}

export interface ValidatedGpsFix {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  altitudeMeters: number | null;
  timestampMs: number;
  isCoarsePrecision: boolean;
}

export interface ReverseGeocodeResult {
  country: string;
  city: string;
  district?: string;
  locality?: string;
  displayName: string;
  provider: 'BigDataCloud' | 'Open-Meteo Geocoding';
}

export interface DiagnosticLogEntry {
  id: string;
  timestampMs: number;
  category: 'permission' | 'gps' | 'geocode' | 'weather' | 'watch' | 'pwa' | 'art' | 'runtime';
  level: 'info' | 'warn' | 'error';
  message: string;
  details?: string;
}

export interface SavedPlace {
  id: string;
  name: string;
  admin1?: string;
  admin2?: string;
  district?: string;
  locality?: string;
  country: string;
  latitude: number;
  longitude: number;
  elevation?: number | null;
  timezone?: string;
  isGeolocated?: boolean;
  locationSource?: LocationSourceKind;
  gpsAccuracyMeters?: number | null;
  gpsTimestampMs?: number | null;
}

export interface PlaceSearchResult {
  id: string;
  name: string;
  admin1?: string;
  admin2?: string;
  country: string;
  latitude: number;
  longitude: number;
  elevation: number | null;
  timezone?: string;
}

export interface CurrentWeather {
  temperature: number;
  apparentTemperature: number | null;
  humidity: number | null;
  precipitation: number | null;
  rain: number | null;
  showers: number | null;
  snowfall: number | null;
  cloudCover: number | null;
  pressureMsl: number | null;
  weatherCode: number;
  windSpeed: number | null;
  windDirection: number | null;
  windGusts: number | null;
  isDay: boolean;
  timeIso: string;
}

export interface HourlyPoint {
  timeIso: string;
  hourLabel: string;
  temperature: number;
  apparentTemperature: number | null;
  humidity: number | null;
  precipitationProbability: number | null;
  precipitation: number | null;
  weatherCode: number;
  cloudCover: number | null;
  windSpeed: number | null;
  isDay: boolean;
}

export interface DailyForecast {
  dateIso: string;
  dayShort: string;
  dayFull: string;
  dateLabel: string;
  weatherCode: number;
  tempMax: number;
  tempMin: number;
  apparentTempMax: number | null;
  apparentTempMin: number | null;
  precipitationProbMax: number | null;
  precipitationSum: number | null;
  sunriseIso: string | null;
  sunsetIso: string | null;
  uvIndexMax: number | null;
  windSpeedMax: number | null;
}

export type TimeOfDayTone = 'day' | 'twilight' | 'night';

export type PaperThemeId = 'auto' | 'cream' | 'apricot' | 'sage' | 'mist' | 'indigo';

export type ScenePrecipType = 'none' | 'rain' | 'snow' | 'storm';

export type SceneTempTint = 'cold' | 'mild' | 'warm';

export interface SceneState {
  cloud: number; // 0..1 normalized cloud cover
  precipIntensity: number; // 0..1 normalized precipitation intensity
  precipType: ScenePrecipType;
  isDay: boolean;
  sunElevation: number; // -1..1 normalized solar height (- below horizon, 0 horizon, +1 zenith)
  moonPhase: number; // 0..1 synodic phase fraction
  moonIlluminationPct: number; // 0..100 astronomical lunar illumination percentage
  wind: number; // km/h
  tempTint: SceneTempTint;
  paperTone: TimeOfDayTone;
  weatherCode: number;
}

export interface AirQualitySummary {
  europeanAqi: number | null;
  pm25: number | null;
  pm10: number | null;
  categoryLabel: string;
  fetchedAt: number;
}

export type WeatherSourceId = 'Open-Meteo' | 'Open-Meteo ECMWF' | 'wttr.in';

export interface ActionGuidance {
  clothingTip: string;
  precipitationTip: string;
  windOutdoorTip: string;
  locationActionSummary: string;
}

export interface WeatherBundle {
  place: SavedPlace;
  source: WeatherSourceId;
  requestedLatitude: number;
  requestedLongitude: number;
  providerLatitude: number;
  providerLongitude: number;
  timezone: string;
  utcOffsetSeconds: number;
  elevation: number | null;
  current: CurrentWeather;
  hourly: HourlyPoint[];
  daily: DailyForecast[];
  yesterdayTempCelsius: number | null;
  yesterdayMaxCelsius: number | null;
  airQuality: AirQualitySummary | null;
  fetchedAt: number;
  transferLatencyMs?: number;
  isStale?: boolean;
  usedFallback?: boolean;
  fallbackReason?: string;
}

export interface AtmosphereTheme {
  archetype: WeatherArchetype;
  conditionTitle: string;
  primaryWash: string;
  secondaryWash: string;
  mistWash: string;
  accentInk: string;
}

export type VerificationVerdict = 'verified' | 'warning' | 'degraded' | 'stale';

export type TransferChannelStatus = 'ok' | 'partial' | 'error' | 'offline';

export interface ModelObservation {
  modelId: 'open_meteo_best' | 'ecmwf_ifs025' | 'icon_seamless' | 'wttr_in';
  modelLabel: string;
  authority: string;
  status: TransferChannelStatus;
  latencyMs: number | null;
  temperatureC: number | null;
  apparentTempC: number | null;
  windSpeedKmh: number | null;
  cloudCoverPct: number | null;
  precipitationMm: number | null;
  pressureHpa: number | null;
  weatherCode: number | null;
  gridLatitude: number | null;
  gridLongitude: number | null;
  timeIso: string | null;
  errorReason?: string;
}

export interface PhysicalInvariantCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface DiscrepancyNotice {
  id: string;
  severity: 'warn' | 'error';
  title: string;
  detail: string;
}

export interface WeatherVerificationReport {
  checkedAtMs: number;
  verdict: VerificationVerdict;
  verdictLabel: string;
  summaryLine: string;
  isCrossChecking: boolean;
  gridOffsetKm: number;
  primaryLatencyMs: number | null;
  ttlRemainingMs: number;
  gpsSummary: {
    geoState: GeolocationStatusState;
    isGeolocated: boolean;
    locationSource: LocationSourceKind;
    accuracyMeters: number | null;
    timestampMs: number | null;
    isSecureContext: boolean;
    isEmbedded: boolean;
    watchingGps: boolean;
    reverseGeocodeSource: string;
  };
  models: ModelObservation[];
  tempSpreadC: number | null;
  windSpreadKmh: number | null;
  invariants: PhysicalInvariantCheck[];
  discrepancies: DiscrepancyNotice[];
}

