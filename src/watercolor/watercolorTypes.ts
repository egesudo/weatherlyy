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

export type DetailSymbolType = 'humidity' | 'wind' | 'uv' | 'sunrise' | 'sunset';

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

export function mapWeatherCodeToCondition(
  weatherCode: number,
  isDay = true,
  windSpeedKmh = 0
): WatercolorCondition {
  // Strong wind takes visual expression on dry/mild skies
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
