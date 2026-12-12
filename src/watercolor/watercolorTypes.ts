import { SceneState, TimeOfDayTone } from '../types/weather';

export type WatercolorCondition =
  | 'clear'
  | 'mainlyClear'
  | 'partlyCloudy'
  | 'cloudy'
  | 'overcast'
  | 'fog'
  | 'drizzle'
  | 'lightRain'
  | 'heavyRain'
  | 'snow'
  | 'snowShowers'
  | 'thunderstorms'
  | 'windy'
  | 'sunrise'
  | 'sunset';

export const ALL_WATERCOLOR_CONDITIONS: WatercolorCondition[] = [
  'clear',
  'mainlyClear',
  'partlyCloudy',
  'cloudy',
  'overcast',
  'fog',
  'drizzle',
  'lightRain',
  'heavyRain',
  'snow',
  'snowShowers',
  'thunderstorms',
  'windy',
  'sunrise',
  'sunset',
];

export type DetailSymbolType = 'humidity' | 'precip' | 'aqi' | 'wind' | 'uv' | 'sunrise' | 'sunset';

export type IllustrationTier = 'hero' | 'forecast' | 'detail' | 'horizon';

export interface WatercolorPalette {
  paperIvory: string;
  inkUmber: string;
  inkWalnut: string;
  inkPencil: string;
  skyLight: string;
  skyMid: string;
  skyDeep: string;
  slateLight: string;
  slateMid: string;
  slateDeep: string;
  sageLight: string;
  sageMid: string;
  sageDeep: string;
  butterLight: string;
  butterMid: string;
  butterDeep: string;
  terracottaLight: string;
  terracottaMid: string;
  terracottaDeep: string;
  earthLight: string;
  earthMid: string;
}

export const WATERCOLOR_PALETTE: WatercolorPalette = {
  paperIvory: '#FBF8F1',
  inkUmber: '#2F2721',
  inkWalnut: '#5A4E43',
  inkPencil: '#6B5E52',
  skyLight: '#D5E2EA',
  skyMid: '#8FAEC2',
  skyDeep: '#4E748C',
  slateLight: '#CBD3D8',
  slateMid: '#6E818F',
  slateDeep: '#455866',
  sageLight: '#DCE4D9',
  sageMid: '#8FA68E',
  sageDeep: '#567056',
  butterLight: '#FAF0C8',
  butterMid: '#F2DF9F',
  butterDeep: '#C9A449',
  terracottaLight: '#ECC9B9',
  terracottaMid: '#C47557',
  terracottaDeep: '#9E5338',
  earthLight: '#D6C3AE',
  earthMid: '#9C8269',
};

export function getPaperHexForTone(tone: TimeOfDayTone): string {
  if (tone === 'night') return '#2B2622';
  if (tone === 'twilight') return '#F6EDE0';
  return '#FBF8F1';
}

export function mapWeatherCodeToCondition(
  weatherCode: number,
  isDay = true,
  windSpeedKmh = 0
): WatercolorCondition {
  if (
    windSpeedKmh >= 28 &&
    (weatherCode === 0 || weatherCode === 1 || weatherCode === 2 || weatherCode === 3)
  ) {
    return 'windy';
  }

  if (weatherCode === 0) return 'clear';
  if (weatherCode === 1) return 'mainlyClear';
  if (weatherCode === 2) return 'partlyCloudy';
  if (weatherCode === 3) return isDay ? 'overcast' : 'cloudy';
  if (weatherCode === 45 || weatherCode === 48) return 'fog';
  if (weatherCode >= 51 && weatherCode <= 57) return 'drizzle';
  if (weatherCode === 61 || weatherCode === 66 || weatherCode === 80) return 'lightRain';
  if (
    weatherCode === 63 ||
    weatherCode === 65 ||
    weatherCode === 67 ||
    weatherCode === 81 ||
    weatherCode === 82
  ) {
    return 'heavyRain';
  }
  if (weatherCode === 71 || weatherCode === 73 || weatherCode === 75 || weatherCode === 77) {
    return 'snow';
  }
  if (weatherCode === 85 || weatherCode === 86) return 'snowShowers';
  if (weatherCode >= 95) return 'thunderstorms';

  return isDay ? 'partlyCloudy' : 'cloudy';
}

export function mapSceneToCondition(scene: SceneState): WatercolorCondition {
  // Art matches data: active precipitation takes priority; 0% cloud cover forces clear sky
  if (scene.precipType === 'storm') return 'thunderstorms';
  if (scene.precipType === 'snow') {
    return scene.precipIntensity >= 0.55 ? 'snowShowers' : 'snow';
  }
  if (scene.precipType === 'rain') {
    if (scene.precipIntensity >= 0.65) return 'heavyRain';
    if (scene.precipIntensity <= 0.3) return 'drizzle';
    return 'lightRain';
  }

  if (scene.weatherCode === 45 || scene.weatherCode === 48) return 'fog';

  if (scene.cloud < 0.1) {
    if (scene.paperTone === 'twilight' && scene.sunElevation >= -0.08 && scene.sunElevation <= 0.14) {
      return scene.isDay ? 'sunset' : 'sunrise';
    }
    return scene.wind >= 28 ? 'windy' : 'clear';
  }

  if (scene.wind >= 28 && scene.cloud < 0.7) {
    return 'windy';
  }

  if (scene.cloud < 0.3) return 'mainlyClear';
  if (scene.cloud < 0.7) return 'partlyCloudy';
  if (scene.cloud < 0.9) return 'cloudy';
  return 'overcast';
}

export function quantizeSceneCacheKey(scene: SceneState, extra = ''): string {
  const cloudBucket = scene.cloud <= 0.05 ? 0 : Math.min(4, Math.ceil(scene.cloud * 4));
  const precipBucket = scene.precipIntensity <= 0 ? 0 : Math.min(3, Math.ceil(scene.precipIntensity * 3));
  const windBucket = Math.min(3, Math.floor(scene.wind / 12));
  const sunBucket = Math.round(scene.sunElevation * 8);
  const moonBucket = scene.moonIlluminationPct < 3 ? -1 : Math.round(scene.moonPhase * 16);
  return `${extra}:c${cloudBucket}:p${scene.precipType}${precipBucket}:d${scene.isDay ? 1 : 0}:s${sunBucket}:m${moonBucket}:w${windBucket}:t${scene.tempTint}:${scene.paperTone}:${scene.weatherCode}`;
}

export function quantizeSunBucket(sunElevation: number): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(sunElevation)) return 3;
  if (sunElevation <= -0.18) return 0;
  if (sunElevation <= 0.02) return 1;
  if (sunElevation <= 0.26) return 2;
  return 3;
}

export function quantizeMoonBucket(moonPhase: number): number {
  const normalized = (((Number.isFinite(moonPhase) ? moonPhase : 0) % 1) + 1) % 1;
  return Math.min(7, Math.floor(normalized * 8));
}

export function iconDrawsMoon(condition: WatercolorCondition, isDay: boolean): boolean {
  return (
    !isDay &&
    (condition === 'clear' || condition === 'mainlyClear' || condition === 'partlyCloudy')
  );
}

/**
 * Coarse cache key for forecast & detail icons: 4 solar levels, ignores wind/tempTint/raw weatherCode,
 * and includes an 8-level moon bucket ONLY for night conditions that draw a moon.
 */
export function iconCacheKey(
  condition: WatercolorCondition,
  isDay: boolean,
  paperTone: TimeOfDayTone,
  sunBucket: number,
  size: number,
  moonBucket = 0
): string {
  const clampedSun = Math.max(0, Math.min(3, Math.round(sunBucket)));
  const sz = Math.round(size);
  const base = `icon3x:${condition}:d${isDay ? 1 : 0}:${paperTone}:s${clampedSun}:sz${sz}`;
  if (iconDrawsMoon(condition, isDay)) {
    const clampedMoon = Math.max(0, Math.min(7, Math.round(moonBucket)));
    return `${base}:m${clampedMoon}`;
  }
  return base;
}

export function detailIconCacheKey(
  symbol: DetailSymbolType,
  paperTone: TimeOfDayTone,
  size: number
): string {
  const defaultDay = paperTone !== 'night';
  const defaultSunBucket = paperTone === 'night' ? 0 : paperTone === 'twilight' ? 1 : 3;
  switch (symbol) {
    case 'precip':
      return iconCacheKey('lightRain', defaultDay, paperTone, defaultSunBucket, size);
    case 'wind':
      return iconCacheKey('windy', defaultDay, paperTone, defaultSunBucket, size);
    case 'uv':
      return iconCacheKey('clear', true, paperTone, 3, size);
    case 'sunrise':
      return iconCacheKey('sunrise', true, paperTone, 2, size);
    case 'sunset':
      return iconCacheKey('sunset', false, paperTone, 1, size);
    case 'humidity':
    case 'aqi':
    default:
      return `${iconCacheKey('overcast', defaultDay, paperTone, defaultSunBucket, size)}:detail-${symbol}`;
  }
}
