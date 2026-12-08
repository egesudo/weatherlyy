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

export interface SavedPlace {
  id: string;
  name: string;
  admin1?: string;
  admin2?: string;
  country: string;
  latitude: number;
  longitude: number;
  elevation?: number | null;
  timezone?: string;
  isGeolocated?: boolean;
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
  precipitationProbability: number | null;
  precipitation: number | null;
  weatherCode: number;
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
  precipitationProbMax: number | null;
  precipitationSum: number | null;
  sunriseIso: string | null;
  sunsetIso: string | null;
  uvIndexMax: number | null;
  windSpeedMax: number | null;
}

export interface WeatherBundle {
  place: SavedPlace;
  timezone: string;
  utcOffsetSeconds: number;
  elevation: number | null;
  current: CurrentWeather;
  hourly: HourlyPoint[];
  daily: DailyForecast[];
  fetchedAt: number;
}

export interface AtmosphereTheme {
  archetype: WeatherArchetype;
  conditionTitle: string;
  primaryWash: string;
  secondaryWash: string;
  mistWash: string;
  accentInk: string;
}
