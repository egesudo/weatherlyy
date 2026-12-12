import {
  ActionGuidance,
  CurrentWeather,
  DailyForecast,
  HourlyPoint,
  ScenePrecipType,
  SceneState,
  SceneTempTint,
  TemperatureUnit,
  TimeOfDayTone,
  WeatherBundle,
} from '../types/weather';
import {
  WatercolorCondition,
  mapSceneToCondition,
} from '../watercolor/watercolorTypes';
import { calculateAstronomySummary } from './astronomyCalculator';
import {
  compassDirection,
  convertTemp,
  formatSpeed,
  uvDescription,
} from './weatherApi';

/**
 * Documented deterministic thresholds (metric base units: °C, km/h, mm, UV index).
 */
export const WEATHER_THRESHOLDS = {
  tempFeelsLikeGapCelsius: 4,
  tempDailyWideSwingCelsius: 10,
  tempMeaningfulShiftCelsius: 5,
  mildOutdoorMinCelsius: 12,
  mildOutdoorMaxCelsius: 26,

  precipNotableProbPct: 50,
  precipDryCeilingPct: 30,
  precipNotableAmountMm: 0.4,
  precipModerateTotalMm: 2.0,
  precipHeavyTotalMm: 10.0,

  windBreezyKmh: 20,
  windWindyKmh: 35,
  windGustCautionKmh: 45,
  windStrongWarningKmh: 50,
  windGustStrongWarningKmh: 65,

  uvModerateMin: 3,
  uvHighMin: 6,
  uvVeryHighMin: 8,
  uvExtremeMin: 11,
} as const;

export type InsightTopic = 'severe' | 'precipitation' | 'wind' | 'temperature' | 'uv' | 'outdoor';

export interface WeatherInsight {
  id: string;
  topic: InsightTopic;
  priority: number; // Lower number = higher priority
  message: string;
}

export interface TemperatureAnalysis {
  currentCelsius: number;
  apparentCelsius: number | null;
  apparentGapCelsius: number | null;
  dailyMinCelsius: number | null;
  dailyMaxCelsius: number | null;
  dailyRangeCelsius: number | null;
  upcomingShift: {
    direction: 'drop' | 'rise';
    deltaCelsius: number;
    daypart: string;
    targetCelsius: number;
  } | null;
  cue: string | null;
}

export interface PrecipitationAnalysis {
  isCurrentlyWet: boolean;
  currentPrecipMm: number | null;
  currentRainMm: number | null;
  rainyPeriod: {
    daypart: string;
    peakProbPct: number | null;
    expectedTotalMm: number;
    intensity: 'light' | 'moderate' | 'heavy';
    isSnow: boolean;
  } | null;
  dailyMaxProbPct: number | null;
  dailyExpectedSumMm: number | null;
  hourlyBannerCue: string | null;
  detailCaption: string;
}

export interface WindAnalysis {
  speedKmh: number | null;
  gustsKmh: number | null;
  directionDeg: number | null;
  compass: string;
  tier: 'unknown' | 'calm' | 'breezy' | 'windy' | 'strong';
  warningMessage: string | null;
  detailCaption: string;
}

export interface UvAnalysis {
  uvMax: number | null;
  level: string;
  recommendation: string | null;
}

export interface WeatherInsightsReport {
  conditionTitle: string;
  scene: SceneState;
  watercolorCondition: WatercolorCondition;
  adviceSentence: string;
  actionGuidance: ActionGuidance;
  temperature: TemperatureAnalysis;
  precipitation: PrecipitationAnalysis;
  wind: WindAnalysis;
  uv: UvAnalysis;
  primaryInsight: WeatherInsight;
  rankedInsights: WeatherInsight[];
}

export interface SkyDataInput {
  weatherCode: number;
  cloudCover: number | null;
  isDay: boolean;
  precipitation?: number | null;
  rain?: number | null;
  showers?: number | null;
  snowfall?: number | null;
  windSpeed?: number | null;
  temperature?: number | null;
  apparentTemperature?: number | null;
  timeIso?: string;
  latitude?: number;
  longitude?: number;
  utcOffsetSeconds?: number;
  paperTone?: TimeOfDayTone;
  sunElevationOverride?: number;
  moonPhaseOverride?: number;
  moonIlluminationPctOverride?: number;
}

export interface SkyDescription {
  label: string;
  iconKey: WatercolorCondition;
  sceneParams: SceneState;
}

export interface DailySkyDescription {
  label: string;
  iconKey: WatercolorCondition;
  precipMmText: string | null;
  sceneParams: SceneState;
}

function isWeatherBundle(data: WeatherBundle | SkyDataInput): data is WeatherBundle {
  return 'current' in data && 'place' in data;
}

function inferCloudPctFromWmo(code: number): number {
  if (code === 0) return 0;
  if (code === 1) return 20;
  if (code === 2) return 50;
  if (code === 3 || code === 45 || code === 48) return 95;
  return 85;
}

function cloudBandLabel(cloudPct: number, isDay: boolean): {
  label: string;
  iconKey: WatercolorCondition;
} {
  if (cloudPct < 10) {
    return {
      label: isDay ? 'Açık' : 'Açık Gece',
      iconKey: 'clear',
    };
  }
  if (cloudPct < 30) {
    return {
      label: 'Az Bulutlu',
      iconKey: 'mainlyClear',
    };
  }
  if (cloudPct < 70) {
    return {
      label: 'Parçalı Bulutlu',
      iconKey: 'partlyCloudy',
    };
  }
  if (cloudPct < 90) {
    return {
      label: 'Çok Bulutlu',
      iconKey: 'cloudy',
    };
  }
  return {
    label: 'Kapalı',
    iconKey: 'overcast',
  };
}

/**
 * Single Source of Truth for sky classification, Turkish condition label, iconKey, and SceneState.
 * Used by Hero label, Hourly "Şimdi" line, advice sentence, icons, and Hero art.
 */
export function describeSky(data: WeatherBundle | SkyDataInput): SkyDescription {
  const input: SkyDataInput = isWeatherBundle(data)
    ? {
        weatherCode: data.current.weatherCode,
        cloudCover: data.current.cloudCover,
        isDay: data.current.isDay,
        precipitation: data.current.precipitation,
        rain: data.current.rain,
        showers: data.current.showers,
        snowfall: data.current.snowfall,
        windSpeed: data.current.windSpeed ?? data.hourly[0]?.windSpeed ?? 0,
        temperature: data.current.temperature,
        apparentTemperature: data.current.apparentTemperature,
        timeIso: data.current.timeIso,
        latitude: data.place.latitude,
        longitude: data.place.longitude,
        utcOffsetSeconds: data.utcOffsetSeconds,
      }
    : data;

  const lat = input.latitude ?? 41.01;
  const lon = input.longitude ?? 28.98;
  const timeIso = input.timeIso ?? (input.isDay ? '2026-06-15T13:00' : '2026-06-15T23:00');
  const utcOffset = input.utcOffsetSeconds ?? 10800;

  const astronomy = calculateAstronomySummary(lat, lon, timeIso, utcOffset);
  const solarAltDeg = astronomy.solarAltitudeDeg;
  const computedSunElevation = Math.max(
    -1,
    Math.min(1, Math.round((solarAltDeg / 65) * 100) / 100)
  );
  const sunElevation =
    input.sunElevationOverride ??
    (input.isDay && computedSunElevation < 0
      ? 0.25
      : !input.isDay && computedSunElevation > 0
        ? -0.25
        : computedSunElevation);

  const moonPhase = Math.max(
    0,
    Math.min(1, input.moonPhaseOverride ?? astronomy.lunar.phaseFraction)
  );
  const moonIlluminationPct =
    input.moonIlluminationPctOverride ??
    Math.round(((1 - Math.cos(2 * Math.PI * moonPhase)) / 2) * 1000) / 10;

  const rawCloudPct =
    input.cloudCover !== null && input.cloudCover !== undefined
      ? Math.max(0, Math.min(100, input.cloudCover))
      : inferCloudPctFromWmo(input.weatherCode);
  const cloud = rawCloudPct / 100;

  const wetMm = Math.max(
    input.precipitation ?? 0,
    input.rain ?? 0,
    input.showers ?? 0,
    input.snowfall ?? 0
  );
  const code = input.weatherCode;
  const isStormCode = code >= 95;
  const isSnowCode =
    (code >= 71 && code <= 77) || code === 85 || code === 86 || (input.snowfall ?? 0) > 0;
  const isDrizzleCode = code >= 51 && code <= 57;
  const isRainCode =
    isDrizzleCode ||
    (code >= 61 && code <= 67) ||
    (code >= 80 && code <= 82) ||
    wetMm > 0.05;

  let precipType: ScenePrecipType = 'none';
  if (isStormCode) precipType = 'storm';
  else if (isSnowCode) precipType = 'snow';
  else if (isRainCode) precipType = 'rain';

  let precipIntensity = 0;
  if (precipType !== 'none') {
    const mmScale = Math.min(1, wetMm / 8);
    const codeFloor =
      isStormCode || code === 65 || code === 82 || code === 75
        ? 0.85
        : code === 63 || code === 81 || code === 73 || code === 85 || code === 86
          ? 0.65
          : isDrizzleCode
            ? 0.22
            : 0.42;
    precipIntensity = Math.max(codeFloor, mmScale);
  }

  const wind = Math.max(0, input.windSpeed ?? 0);
  const refTemp = input.apparentTemperature ?? input.temperature ?? 18;
  const tempTint: SceneTempTint = refTemp <= 8 ? 'cold' : refTemp >= 23 ? 'warm' : 'mild';

  let paperTone: TimeOfDayTone = input.paperTone ?? 'day';
  if (!input.paperTone) {
    if (!input.isDay && solarAltDeg < -6) {
      paperTone = 'night';
    } else if (solarAltDeg >= -6 && solarAltDeg <= 6) {
      paperTone = 'twilight';
    } else if (!input.isDay) {
      paperTone = 'night';
    } else {
      paperTone = 'day';
    }
  }

  const sceneParams: SceneState = {
    cloud,
    precipIntensity,
    precipType,
    isDay: input.isDay,
    sunElevation,
    moonPhase,
    moonIlluminationPct,
    wind,
    tempTint,
    paperTone,
    weatherCode: code,
  };

  let label: string;
  let iconKey: WatercolorCondition;

  if (precipType === 'storm') {
    label = 'Gök Gürültülü Sağanak';
    iconKey = 'thunderstorms';
  } else if (precipType === 'snow') {
    const heavySnow = code === 85 || code === 86 || code === 75 || wetMm >= 2.0;
    label = heavySnow ? 'Kar Sağanağı' : 'Kar Yağışlı';
    iconKey = heavySnow ? 'snowShowers' : 'snow';
  } else if (precipType === 'rain') {
    if (isDrizzleCode || (wetMm > 0.05 && wetMm < 0.4 && code < 60)) {
      label = 'Çisenti';
      iconKey = 'drizzle';
    } else if (code === 65 || code === 82 || wetMm >= 6.0) {
      label = 'Şiddetli Yağmur';
      iconKey = 'heavyRain';
    } else if (code === 63 || code === 81 || wetMm >= 2.0) {
      label = 'Orta Yağmur';
      iconKey = 'heavyRain';
    } else {
      label = 'Hafif Yağmur';
      iconKey = 'lightRain';
    }
  } else if (code === 45 || code === 48) {
    label = code === 48 ? 'Kırağılı Sis' : 'Sisli';
    iconKey = 'fog';
  } else {
    const band = cloudBandLabel(rawCloudPct, input.isDay);
    label = band.label;
    iconKey = band.iconKey;
  }

  return {
    label,
    iconKey,
    sceneParams,
  };
}

/**
 * Classifies 7-day daily rows using daily precipitationSum + weatherCode so days
 * with differing rainfall amounts show distinct labels, icons, and mm readouts.
 */
export function describeDailySky(
  day: DailyForecast,
  paperTone: TimeOfDayTone = 'day'
): DailySkyDescription {
  const code = day.weatherCode;
  const mm = day.precipitationSum ?? 0;
  const hasMeasurableRain = day.precipitationSum !== null && day.precipitationSum >= 0.1;

  const isStorm = code >= 95;
  const isSnow = (code >= 71 && code <= 77) || code === 85 || code === 86;
  const isRainCode = (code >= 51 && code <= 67) || (code >= 80 && code <= 82);
  const isFog = code === 45 || code === 48;
  const isDrizzleCode = code >= 51 && code <= 57;

  let label: string;
  let iconKey: WatercolorCondition;
  let cloud = 0.5;
  let precipType: ScenePrecipType = 'none';
  let precipIntensity = 0;

  if (isStorm) {
    label = 'Fırtına';
    iconKey = 'thunderstorms';
    cloud = 0.95;
    precipType = 'storm';
    precipIntensity = 0.9;
  } else if (isSnow) {
    const heavy = code === 85 || code === 86 || code === 75 || mm >= 4;
    label = heavy ? 'Kar Sağanağı' : 'Kar';
    iconKey = heavy ? 'snowShowers' : 'snow';
    cloud = 0.92;
    precipType = 'snow';
    precipIntensity = heavy ? 0.75 : 0.45;
  } else if (isRainCode || mm >= 0.2) {
    precipType = 'rain';
    cloud = mm >= 5 ? 0.92 : 0.78;
    if (mm >= 15 || code === 65 || code === 82) {
      label = 'Şiddetli Yağmur';
      iconKey = 'heavyRain';
      precipIntensity = 0.92;
    } else if (mm >= 5 || code === 63 || code === 81) {
      label = 'Orta Yağmur';
      iconKey = 'heavyRain';
      precipIntensity = 0.68;
    } else if (mm >= 1.2 || code === 61 || code === 66 || code === 80) {
      label = 'Hafif Yağmur';
      iconKey = 'lightRain';
      precipIntensity = 0.44;
    } else if (isDrizzleCode || mm >= 0.2) {
      label = 'Çisenti';
      iconKey = 'drizzle';
      precipIntensity = 0.24;
    } else {
      label = 'Hafif Yağmur';
      iconKey = 'lightRain';
      precipIntensity = 0.35;
    }
  } else if (isFog) {
    label = 'Sisli';
    iconKey = 'fog';
    cloud = 0.9;
  } else if (code === 0) {
    label = 'Açık';
    iconKey = 'clear';
    cloud = 0.04;
  } else if (code === 1) {
    label = 'Az Bulutlu';
    iconKey = 'mainlyClear';
    cloud = 0.2;
  } else if (code === 2) {
    label = 'Parçalı Bulutlu';
    iconKey = 'partlyCloudy';
    cloud = 0.5;
  } else {
    label = 'Kapalı';
    iconKey = 'overcast';
    cloud = 0.94;
  }

  const precipMmText =
    hasMeasurableRain || precipType !== 'none'
      ? `${mm.toFixed(1)} mm`
      : null;

  const sceneParams: SceneState = {
    cloud,
    precipIntensity,
    precipType,
    isDay: true,
    sunElevation: 0.48,
    moonPhase: 0.25,
    moonIlluminationPct: 50,
    wind: Math.max(0, day.windSpeedMax ?? 0),
    tempTint: day.tempMax <= 8 ? 'cold' : day.tempMax >= 24 ? 'warm' : 'mild',
    paperTone,
    weatherCode: code,
  };

  return {
    label,
    iconKey,
    precipMmText,
    sceneParams,
  };
}

export function deriveScene(data: WeatherBundle): SceneState {
  return describeSky(data).sceneParams;
}

export function buildAdvice(data: WeatherBundle, unit: TemperatureUnit = 'C'): string {
  const sky = describeSky(data);
  const scene = sky.sceneParams;
  const next12h = data.hourly.slice(0, 12);
  const today = data.daily[0];

  const probs = next12h
    .map((h) => h.precipitationProbability)
    .filter((v): v is number => v !== null);
  const maxPrecipProb12h =
    probs.length > 0 ? Math.max(...probs) : (today?.precipitationProbMax ?? 0);

  const summedMm12h =
    Math.round(
      next12h.reduce((sum, h) => sum + (h.precipitation ?? 0), 0) * 10
    ) / 10;

  const windSpeeds = next12h
    .map((h) => h.windSpeed)
    .filter((v): v is number => v !== null);
  const peakWind12h = Math.max(
    scene.wind,
    windSpeeds.length > 0 ? Math.max(...windSpeeds) : 0,
    data.current.windGusts ?? 0
  );

  const feelsRaw = data.current.apparentTemperature ?? data.current.temperature;
  const feelsDisplay = convertTemp(feelsRaw, unit);
  const uvMax = today?.uvIndexMax ?? null;

  let yesterdayClause = '';
  if (data.yesterdayTempCelsius !== null && Number.isFinite(data.yesterdayTempCelsius)) {
    const rawDiff = data.current.temperature - data.yesterdayTempCelsius;
    const displayDiff =
      unit === 'F' ? Math.round(Math.abs((rawDiff * 9) / 5)) : Math.round(Math.abs(rawDiff));
    if (displayDiff >= 1) {
      yesterdayClause =
        rawDiff > 0
          ? `dünden ${displayDiff}° daha sıcak`
          : `dünden ${displayDiff}° daha soğuk`;
    } else {
      yesterdayClause = 'dünle aynı sıcaklıkta';
    }
  }

  const windPart = formatSpeed(peakWind12h, unit);
  const uvPart =
    uvMax !== null && uvMax >= 6 && scene.isDay
      ? `, UV ${Math.round(uvMax)} (${uvDescription(uvMax).toLowerCase()})`
      : '';

  let bodyClause: string;
  if (scene.precipType === 'storm') {
    bodyClause = `Önümüzdeki 12 saatte %${Math.round(maxPrecipProb12h)} olasılıkla ${summedMm12h.toFixed(1)} mm ${sky.label.toLowerCase()}, ${windPart} rüzgar ve ${feelsDisplay}° hissedilen sıcaklık bekleniyor${uvPart}`;
  } else if (scene.precipType === 'snow' || (next12h.some((h) => isSnowWeatherCode(h.weatherCode)) && (maxPrecipProb12h >= 35 || summedMm12h >= 0.2))) {
    bodyClause = `Önümüzdeki 12 saatte %${Math.round(maxPrecipProb12h)} olasılıkla ${summedMm12h.toFixed(1)} mm kar yağışı, ${feelsDisplay}° hissedilen sıcaklık ve ${windPart} rüzgar etkili olacak${uvPart}`;
  } else if (maxPrecipProb12h >= 40 || summedMm12h >= 0.4 || scene.precipIntensity > 0) {
    bodyClause = `Önümüzdeki 12 saatte %${Math.round(maxPrecipProb12h)} yağış olasılığıyla toplam ${summedMm12h.toFixed(1)} mm yağmur, ${feelsDisplay}° hissedilen sıcaklık ve ${windPart} rüzgar bekleniyor${uvPart}`;
  } else if (peakWind12h >= WEATHER_THRESHOLDS.windWindyKmh) {
    bodyClause = `Önümüzdeki 12 saatte yağış beklenmezken (%${Math.round(maxPrecipProb12h)}, ${summedMm12h.toFixed(1)} mm) ${windPart} rüzgar ve ${feelsDisplay}° hissedilen sıcaklık öne çıkıyor${uvPart}`;
  } else if (uvMax !== null && uvMax >= WEATHER_THRESHOLDS.uvHighMin && scene.isDay) {
    bodyClause = `Önümüzdeki 12 saatte %${Math.round(maxPrecipProb12h)} yağış olasılığı (${summedMm12h.toFixed(1)} mm) ve ${windPart} esinti eşliğinde ${feelsDisplay}° hissedilirken UV indeksi ${Math.round(uvMax)} düzeyine çıkacak`;
  } else {
    const normalizedSky = sky.label === 'Açık Gece' ? 'açık gökyüzüyle' : `${sky.label.toLowerCase()} gökyüzüyle`;
    bodyClause = `Önümüzdeki 12 saat ${normalizedSky} %${Math.round(maxPrecipProb12h)} yağış olasılığı (${summedMm12h.toFixed(1)} mm), ${feelsDisplay}° hissedilen sıcaklık ve ${windPart} rüzgarla geçecek${uvPart}`;
  }

  return yesterdayClause ? `${bodyClause}; hava ${yesterdayClause}.` : `${bodyClause}.`;
}

function getLocalDaypart(isoTime: string): string {
  const hourStr = isoTime.slice(11, 13);
  const hour = Number(hourStr);
  if (!Number.isFinite(hour)) return 'günün ilerleyen saatlerinde';
  if (hour >= 5 && hour < 12) return 'bu sabah';
  if (hour >= 12 && hour < 17) return 'öğleden sonra';
  if (hour >= 17 && hour < 21) return 'bu akşam';
  return 'bu gece';
}

function isSnowWeatherCode(code: number): boolean {
  return (code >= 71 && code <= 77) || code === 85 || code === 86;
}

function isThunderstormCode(code: number): boolean {
  return code >= 95;
}

export function analyzeTemperature(
  current: CurrentWeather,
  hourly: HourlyPoint[],
  today: DailyForecast | undefined,
  unit: TemperatureUnit
): TemperatureAnalysis {
  const currentCelsius = current.temperature;
  const apparentCelsius = current.apparentTemperature;
  const apparentGapCelsius =
    apparentCelsius !== null ? Math.round((apparentCelsius - currentCelsius) * 10) / 10 : null;

  const dailyMinCelsius = today ? today.tempMin : null;
  const dailyMaxCelsius = today ? today.tempMax : null;
  const dailyRangeCelsius =
    dailyMinCelsius !== null && dailyMaxCelsius !== null
      ? Math.round((dailyMaxCelsius - dailyMinCelsius) * 10) / 10
      : null;

  // Inspect next 18 hours in local time for meaningful >= 5°C shifts
  let upcomingShift: TemperatureAnalysis['upcomingShift'] = null;
  const horizonHours = hourly.slice(1, 19);
  if (horizonHours.length > 0) {
    let sharpestDrop = { delta: 0, point: horizonHours[0] };
    let sharpestRise = { delta: 0, point: horizonHours[0] };

    for (const pt of horizonHours) {
      const diff = pt.temperature - currentCelsius;
      if (diff < sharpestDrop.delta) {
        sharpestDrop = { delta: diff, point: pt };
      }
      if (diff > sharpestRise.delta) {
        sharpestRise = { delta: diff, point: pt };
      }
    }

    if (Math.abs(sharpestDrop.delta) >= WEATHER_THRESHOLDS.tempMeaningfulShiftCelsius) {
      upcomingShift = {
        direction: 'drop',
        deltaCelsius: Math.round(Math.abs(sharpestDrop.delta)),
        daypart: getLocalDaypart(sharpestDrop.point.timeIso),
        targetCelsius: sharpestDrop.point.temperature,
      };
    } else if (sharpestRise.delta >= WEATHER_THRESHOLDS.tempMeaningfulShiftCelsius) {
      upcomingShift = {
        direction: 'rise',
        deltaCelsius: Math.round(sharpestRise.delta),
        daypart: getLocalDaypart(sharpestRise.point.timeIso),
        targetCelsius: sharpestRise.point.temperature,
      };
    }
  }

  let cue: string | null = null;
  if (upcomingShift?.direction === 'drop') {
    cue = `Sıcaklık ${upcomingShift.daypart} ${convertTemp(upcomingShift.targetCelsius, unit)}° civarına düşecek.`;
  } else if (upcomingShift?.direction === 'rise') {
    cue = `Sıcaklık ${upcomingShift.daypart} ${convertTemp(upcomingShift.targetCelsius, unit)}° civarına yükselecek.`;
  } else if (
    apparentGapCelsius !== null &&
    Math.abs(apparentGapCelsius) >= WEATHER_THRESHOLDS.tempFeelsLikeGapCelsius
  ) {
    cue =
      apparentGapCelsius < 0
        ? `Rüzgar ve nem nedeniyle ${convertTemp(currentCelsius, unit)}° değerinden daha serin hissediliyor.`
        : `Nemli hava nedeniyle ${convertTemp(currentCelsius, unit)}° değerinden daha sıcak hissediliyor.`;
  } else if (
    dailyRangeCelsius !== null &&
    dailyRangeCelsius >= WEATHER_THRESHOLDS.tempDailyWideSwingCelsius &&
    dailyMinCelsius !== null &&
    dailyMaxCelsius !== null
  ) {
    cue = `Bugün ${convertTemp(dailyMinCelsius, unit)}° ile ${convertTemp(dailyMaxCelsius, unit)}° arasında belirgin sıcaklık farkı var.`;
  }

  return {
    currentCelsius,
    apparentCelsius,
    apparentGapCelsius,
    dailyMinCelsius,
    dailyMaxCelsius,
    dailyRangeCelsius,
    upcomingShift,
    cue,
  };
}

export function analyzePrecipitation(
  current: CurrentWeather,
  hourly: HourlyPoint[],
  today: DailyForecast | undefined
): PrecipitationAnalysis {
  const currentPrecipMm = current.precipitation;
  const currentRainMm = current.rain;
  const isCurrentlyWet =
    (currentPrecipMm !== null && currentPrecipMm >= WEATHER_THRESHOLDS.precipNotableAmountMm) ||
    (currentRainMm !== null && currentRainMm >= WEATHER_THRESHOLDS.precipNotableAmountMm) ||
    (current.weatherCode >= 51 && current.weatherCode <= 86) ||
    isThunderstormCode(current.weatherCode);

  const horizonHours = hourly.slice(1, 19);
  const wetHours = horizonHours.filter((pt) => {
    const probHit =
      pt.precipitationProbability !== null &&
      pt.precipitationProbability >= WEATHER_THRESHOLDS.precipNotableProbPct;
    const amtHit =
      pt.precipitation !== null && pt.precipitation >= WEATHER_THRESHOLDS.precipNotableAmountMm;
    return probHit || amtHit;
  });

  let rainyPeriod: PrecipitationAnalysis['rainyPeriod'] = null;
  if (wetHours.length > 0) {
    const firstWet = wetHours[0];
    const probs = wetHours
      .map((h) => h.precipitationProbability)
      .filter((v): v is number => v !== null);
    const peakProbPct = probs.length > 0 ? Math.max(...probs) : null;
    const expectedTotalMm =
      Math.round(
        wetHours.reduce((sum, h) => sum + (h.precipitation ?? 0), 0) * 10
      ) / 10;

    const intensity: 'light' | 'moderate' | 'heavy' =
      expectedTotalMm >= WEATHER_THRESHOLDS.precipHeavyTotalMm
        ? 'heavy'
        : expectedTotalMm >= WEATHER_THRESHOLDS.precipModerateTotalMm
          ? 'moderate'
          : 'light';

    rainyPeriod = {
      daypart: getLocalDaypart(firstWet.timeIso),
      peakProbPct,
      expectedTotalMm,
      intensity,
      isSnow: wetHours.some((h) => isSnowWeatherCode(h.weatherCode)),
    };
  }

  const dailyMaxProbPct = today ? today.precipitationProbMax : null;
  const dailyExpectedSumMm = today ? today.precipitationSum : null;

  let hourlyBannerCue: string | null = null;
  if (rainyPeriod) {
    const noun = rainyPeriod.isSnow ? 'Kar' : 'Yağmur';
    const probText =
      rainyPeriod.peakProbPct !== null ? `%${rainyPeriod.peakProbPct} olasılık` : null;
    const amtText =
      rainyPeriod.expectedTotalMm >= 0.2
        ? `${rainyPeriod.expectedTotalMm.toFixed(1)} mm bekleniyor`
        : null;
    const meta = [probText, amtText].filter(Boolean).join(', ');
    hourlyBannerCue = meta
      ? `${rainyPeriod.daypart.charAt(0).toUpperCase() + rainyPeriod.daypart.slice(1)} ${noun.toLowerCase()} görülebilir (${meta})`
      : `${rainyPeriod.daypart.charAt(0).toUpperCase() + rainyPeriod.daypart.slice(1)} ${noun.toLowerCase()} bekleniyor`;
  }

  let detailCaption = 'Kuru hava';
  if (currentRainMm !== null && currentRainMm > 0) {
    detailCaption = `Şu an yağmur: ${currentRainMm.toFixed(1)} mm`;
  } else if (currentPrecipMm !== null && currentPrecipMm > 0) {
    detailCaption = `Şu an yağış: ${currentPrecipMm.toFixed(1)} mm`;
  } else if (dailyMaxProbPct !== null && dailyMaxProbPct >= WEATHER_THRESHOLDS.precipNotableProbPct) {
    detailCaption =
      dailyExpectedSumMm !== null && dailyExpectedSumMm > 0
        ? `Bugün: %${dailyMaxProbPct} olasılık · ${dailyExpectedSumMm.toFixed(1)} mm`
        : `Bugün: %${dailyMaxProbPct} yağmur olasılığı`;
  } else if (dailyMaxProbPct !== null) {
    detailCaption = `Bugün: %${dailyMaxProbPct} yağmur olasılığı`;
  }

  return {
    isCurrentlyWet,
    currentPrecipMm,
    currentRainMm,
    rainyPeriod,
    dailyMaxProbPct,
    dailyExpectedSumMm,
    hourlyBannerCue,
    detailCaption,
  };
}

export function analyzeWind(
  current: CurrentWeather,
  hourly: HourlyPoint[],
  today: DailyForecast | undefined,
  unit: TemperatureUnit
): WindAnalysis {
  const speedKmh = current.windSpeed;
  const gustsKmh = current.windGusts;
  const directionDeg = current.windDirection;
  const compass = compassDirection(directionDeg);

  const upcomingPeakKmh = hourly
    .slice(0, 12)
    .reduce<number | null>((max, h) => {
      if (h.windSpeed === null) return max;
      return max === null ? h.windSpeed : Math.max(max, h.windSpeed);
    }, speedKmh);

  const dailyPeak = today?.windSpeedMax ?? null;
  const effectiveSpeed = Math.max(speedKmh ?? 0, upcomingPeakKmh ?? 0, dailyPeak ?? 0);
  const effectiveGust = gustsKmh ?? 0;

  if (speedKmh === null && gustsKmh === null && upcomingPeakKmh === null) {
    return {
      speedKmh: null,
      gustsKmh: null,
      directionDeg,
      compass,
      tier: 'unknown',
      warningMessage: null,
      detailCaption: 'Rüzgar verisi yok',
    };
  }

  let tier: WindAnalysis['tier'] = 'calm';
  let warningMessage: string | null = null;

  if (
    effectiveSpeed >= WEATHER_THRESHOLDS.windStrongWarningKmh ||
    effectiveGust >= WEATHER_THRESHOLDS.windGustStrongWarningKmh
  ) {
    tier = 'strong';
    warningMessage =
      gustsKmh !== null && gustsKmh >= WEATHER_THRESHOLDS.windGustStrongWarningKmh
        ? `${formatSpeed(gustsKmh, unit)} hıza ulaşan kuvvetli rüzgar bekleniyor; açık alanlarda dikkatli olun.`
        : 'Bugün kuvvetli rüzgar bekleniyor; açık güzergahlarda dikkatli olun.';
  } else if (
    effectiveSpeed >= WEATHER_THRESHOLDS.windWindyKmh ||
    effectiveGust >= WEATHER_THRESHOLDS.windGustCautionKmh
  ) {
    tier = 'windy';
    warningMessage = 'Bugün sert ve hamleli rüzgar bekleniyor; dışarıdaki hafif eşyaları sabitleyin.';
  } else if (effectiveSpeed >= WEATHER_THRESHOLDS.windBreezyKmh) {
    tier = 'breezy';
  }

  const label =
    tier === 'strong'
      ? 'Kuvvetli rüzgar'
      : tier === 'windy'
        ? 'Rüzgarlı'
        : tier === 'breezy'
          ? 'Düzenli esinti'
          : 'Sakin ve hafif';

  const parts = [label];
  if (compass) parts.push(compass);
  if (gustsKmh !== null && gustsKmh >= WEATHER_THRESHOLDS.windBreezyKmh) {
    parts.push(`Hamle ${formatSpeed(gustsKmh, unit)}`);
  }

  return {
    speedKmh,
    gustsKmh,
    directionDeg,
    compass,
    tier,
    warningMessage,
    detailCaption: parts.join(' · '),
  };
}

export function analyzeUv(today: DailyForecast | undefined, isDay: boolean): UvAnalysis {
  const uvMax = today?.uvIndexMax ?? null;
  if (uvMax === null) {
    return {
      uvMax: null,
      level: 'Veri yok',
      recommendation: null,
    };
  }

  const rounded = Math.round(uvMax);
  const level = uvDescription(uvMax);

  let recommendation: string;
  if (uvMax >= WEATHER_THRESHOLDS.uvExtremeMin) {
    recommendation = 'Bugün aşırı UV var; öğle güneşinden kaçının ve tam koruma kullanın.';
  } else if (uvMax >= WEATHER_THRESHOLDS.uvVeryHighMin) {
    recommendation = 'Bugün çok yüksek UV bekleniyor; öğle saatlerinde gölgede kalın ve güneş kremi sürün.';
  } else if (uvMax >= WEATHER_THRESHOLDS.uvHighMin) {
    recommendation = 'Bugün UV zirvesi yüksek; güneş gözlüğü ve öğle gölgesi önerilir.';
  } else if (uvMax >= WEATHER_THRESHOLDS.uvModerateMin) {
    recommendation = isDay
      ? 'Orta düzey UV; öğle saatlerinde güneş koruması yararlı olur.'
      : 'Gün içinde orta düzey UV bekleniyor.';
  } else {
    recommendation = 'UV düzeyi düşük; ek güneş koruması gerekmiyor.';
  }

  void rounded;

  return {
    uvMax,
    level,
    recommendation,
  };
}

export function buildActionGuidance(
  bundle: WeatherBundle,
  temp: TemperatureAnalysis,
  precip: PrecipitationAnalysis,
  wind: WindAnalysis,
  uv: UvAnalysis,
  unit: TemperatureUnit
): ActionGuidance {
  const placeName = bundle.place.name?.trim() || 'Bölgeniz';
  const feelsC = temp.apparentCelsius ?? temp.currentCelsius;
  const isSnowNowOrSoon =
    Boolean(precip.rainyPeriod?.isSnow) || isSnowWeatherCode(bundle.current.weatherCode);

  let clothingTip: string;
  if (isSnowNowOrSoon || feelsC <= 4) {
    clothingTip = 'Kalın kaban, bere ve soğuğa dayanıklı katmanlı giyim önerilir.';
  } else if (feelsC <= 12) {
    clothingTip = 'Ceket veya kalın hırka uygun; akşam saatlerinde hava daha da serinleyebilir.';
  } else if (feelsC <= 19) {
    clothingTip = 'İnce katmanlı giyim veya hafif bir dış katman gün boyu konfor sağlar.';
  } else if (feelsC <= 26) {
    clothingTip = 'Hafif ve nefes alan kıyafetler dışarıda rahatlık sağlar.';
  } else {
    clothingTip = 'İnce, açık renkli ve terletmeyen kıyafetler ile bol su tüketimi önerilir.';
  }

  if (temp.upcomingShift?.direction === 'drop') {
    const daypartLabel =
      temp.upcomingShift.daypart.charAt(0).toUpperCase() + temp.upcomingShift.daypart.slice(1);
    clothingTip += ` ${daypartLabel} ${convertTemp(temp.upcomingShift.targetCelsius, unit)}° civarına düşüşe karşı ek katman alın.`;
  } else if (
    temp.dailyRangeCelsius !== null &&
    temp.dailyRangeCelsius >= WEATHER_THRESHOLDS.tempDailyWideSwingCelsius
  ) {
    clothingTip += ` Gün içi ${Math.round(temp.dailyRangeCelsius)}° sıcaklık farkına göre katmanlı giyinin.`;
  }

  let precipitationTip: string;
  if (isThunderstormCode(bundle.current.weatherCode)) {
    precipitationTip =
      'Gök gürültülü sağanak nedeniyle açık alan planlarını erteleyin ve kapalı alanda kalın.';
  } else if (isSnowNowOrSoon) {
    precipitationTip =
      'Kar ve kaygan zemin riskine karşı su geçirmez, tabanı tutucu ayakkabı tercih edin.';
  } else if (precip.isCurrentlyWet) {
    precipitationTip =
      'Şu an yağış görülüyor; dışarı çıkarken şemsiye veya su geçirmez yağmurluk alın.';
  } else if (precip.rainyPeriod) {
    const daypartLabel =
      precip.rainyPeriod.daypart.charAt(0).toUpperCase() + precip.rainyPeriod.daypart.slice(1);
    const prob = precip.rainyPeriod.peakProbPct ?? 50;
    precipitationTip = `${daypartLabel} %${Math.round(prob)} yağış olasılığına karşı yanınızda şemsiye bulundurun.`;
  } else {
    precipitationTip =
      'Önümüzdeki saatlerde belirgin yağış beklenmiyor; şemsiye ihtiyacı düşük.';
  }

  let windOutdoorTip: string;
  if (wind.tier === 'strong') {
    windOutdoorTip =
      wind.warningMessage ??
      'Kuvvetli rüzgar bekleniyor; açık alanlarda ve ağaç altlarında dikkatli olun.';
  } else if (wind.tier === 'windy') {
    windOutdoorTip = `Rüzgar zaman zaman sert esebilir (${formatSpeed(wind.gustsKmh ?? wind.speedKmh, unit)}); rüzgar kesen dış katman önerilir.`;
  } else if (uv.uvMax !== null && uv.uvMax >= WEATHER_THRESHOLDS.uvHighMin && bundle.current.isDay) {
    windOutdoorTip = `Rüzgar hafif seyrederken UV (${Math.round(uv.uvMax)}) yüksek; güneş gözlüğü ve güneş kremi kullanın.`;
  } else if (bundle.current.weatherCode === 45 || bundle.current.weatherCode === 48) {
    windOutdoorTip = 'Sis görüş mesafesini azaltıyor; yürüyüş ve trafikte ekstra dikkatli olun.';
  } else {
    windOutdoorTip =
      'Rüzgar hafif seyrediyor; yürüyüş ve açık hava planları için koşullar elverişli.';
  }

  const leadCue =
    isThunderstormCode(bundle.current.weatherCode) || precip.isCurrentlyWet || precip.rainyPeriod
      ? precipitationTip
      : wind.tier === 'strong' || wind.tier === 'windy'
        ? windOutdoorTip
        : clothingTip;

  return {
    clothingTip,
    precipitationTip,
    windOutdoorTip,
    locationActionSummary: `${placeName} için aksiyon özeti: ${leadCue}`,
  };
}

export function analyzeWeather(
  bundle: WeatherBundle,
  unit: TemperatureUnit
): WeatherInsightsReport {
  const { current, hourly, daily } = bundle;
  const today = daily[0];

  const sky = describeSky(bundle);
  const scene = sky.sceneParams;
  const adviceSentence = buildAdvice(bundle, unit);
  const conditionTitle = sky.label;
  const watercolorCondition = sky.iconKey ?? mapSceneToCondition(scene);

  const temperature = analyzeTemperature(current, hourly, today, unit);
  const precipitation = analyzePrecipitation(current, hourly, today);
  const wind = analyzeWind(current, hourly, today, unit);
  const uv = analyzeUv(today, scene.isDay);

  const candidates: WeatherInsight[] = [];

  // Tier 1: Severe or high-impact present weather
  if (isThunderstormCode(current.weatherCode)) {
    candidates.push({
      id: 'thunderstorm-active',
      topic: 'severe',
      priority: 1,
      message: 'Yakınlarda gök gürültülü sağanak var; fırtına geçene kadar kapalı alanda kalın.',
    });
  } else if (wind.tier === 'strong' && wind.warningMessage) {
    candidates.push({
      id: 'wind-strong',
      topic: 'wind',
      priority: 2,
      message: wind.warningMessage,
    });
  } else if (isSnowWeatherCode(current.weatherCode)) {
    candidates.push({
      id: 'snow-active',
      topic: 'precipitation',
      priority: 2,
      message: 'Kar yağışı etkili oluyor; sıcak giyinin ve yollarda dikkatli ilerleyin.',
    });
  } else if (
    precipitation.isCurrentlyWet &&
    (precipitation.currentRainMm ?? precipitation.currentPrecipMm ?? 0) >= 2.5
  ) {
    candidates.push({
      id: 'rain-heavy-now',
      topic: 'precipitation',
      priority: 2,
      message: 'Şu anda sürekli yağmur yağıyor; su geçirmez giysi ve şemsiye önerilir.',
    });
  }

  // Tier 2: Actionable precipitation or wind ahead
  if (precipitation.rainyPeriod) {
    const rp = precipitation.rainyPeriod;
    if (rp.isSnow) {
      candidates.push({
        id: 'snow-ahead',
        topic: 'precipitation',
        priority: 3,
        message: `${rp.daypart.charAt(0).toUpperCase() + rp.daypart.slice(1)} kar yağışı görülebilir; kalın giysiler bulundurun.`,
      });
    } else if (!precipitation.isCurrentlyWet) {
      const probClause = rp.peakProbPct !== null ? ` (%${rp.peakProbPct} olasılık)` : '';
      candidates.push({
        id: 'umbrella-ahead',
        topic: 'precipitation',
        priority: 3,
        message: `${rp.daypart.charAt(0).toUpperCase() + rp.daypart.slice(1)} şemsiye gerekebilir${probClause}.`,
      });
    } else {
      candidates.push({
        id: 'rain-continuing',
        topic: 'precipitation',
        priority: 3,
        message: `Hafif yağmur sürüyor; ${rp.daypart} şemsiyenizi yanınızda bulundurun.`,
      });
    }
  } else if (precipitation.isCurrentlyWet) {
    candidates.push({
      id: 'rain-light-now',
      topic: 'precipitation',
      priority: 3,
      message: 'Şu anda hafif yağış geçiyor; ince bir yağmurluk veya şemsiye işinize yarayabilir.',
    });
  }

  if (wind.tier === 'windy' && wind.warningMessage) {
    candidates.push({
      id: 'wind-caution',
      topic: 'wind',
      priority: 4,
      message: wind.warningMessage,
    });
  }

  // Tier 3: Meaningful temperature shift, feels-like difference, or high UV
  if (temperature.upcomingShift) {
    const shift = temperature.upcomingShift;
    const targetDisplay = `${convertTemp(shift.targetCelsius, unit)}°`;
    candidates.push({
      id: `temp-${shift.direction}`,
      topic: 'temperature',
      priority: 5,
      message:
        shift.direction === 'drop'
          ? `Sıcaklık ${shift.daypart} ${targetDisplay} civarına düşecek; yanınıza ek bir kat alın.`
          : `Sıcaklık ${shift.daypart} ${targetDisplay} civarına yükselecek.`,
    });
  } else if (
    temperature.apparentGapCelsius !== null &&
    Math.abs(temperature.apparentGapCelsius) >= WEATHER_THRESHOLDS.tempFeelsLikeGapCelsius &&
    temperature.cue
  ) {
    candidates.push({
      id: 'temp-apparent-gap',
      topic: 'temperature',
      priority: 6,
      message: temperature.cue,
    });
  }

  if (
    uv.uvMax !== null &&
    uv.uvMax >= WEATHER_THRESHOLDS.uvHighMin &&
    current.isDay &&
    uv.recommendation
  ) {
    candidates.push({
      id: 'uv-exposure',
      topic: 'uv',
      priority: 6,
      message: uv.recommendation,
    });
  }

  // Tier 4: Calm / outdoor suitability or quiet weather fallback
  const isDryEnough =
    !precipitation.isCurrentlyWet &&
    !precipitation.rainyPeriod &&
    (precipitation.dailyMaxProbPct === null ||
      precipitation.dailyMaxProbPct <= WEATHER_THRESHOLDS.precipDryCeilingPct);
  const isCalmWind = wind.tier === 'calm' || wind.tier === 'breezy' || wind.tier === 'unknown';
  const isMildTemp =
    current.temperature >= WEATHER_THRESHOLDS.mildOutdoorMinCelsius &&
    current.temperature <= WEATHER_THRESHOLDS.mildOutdoorMaxCelsius;

  if (isDryEnough && isCalmWind && isMildTemp && current.weatherCode <= 2) {
    candidates.push({
      id: 'outdoor-suitable',
      topic: 'outdoor',
      priority: 7,
      message: current.isDay
        ? 'Açık gökyüzü ve hafif rüzgar bugün dışarıda vakit geçirmek için çok elverişli.'
        : 'Sakin ve kuru bir gece; açık hava oldukça rahat.',
    });
  } else if (current.weatherCode === 45 || current.weatherCode === 48) {
    candidates.push({
      id: 'fog-visibility',
      topic: 'outdoor',
      priority: 7,
      message: 'Sis görüş mesafesini azaltıyor; yollarda ve açık alanlarda dikkatli olun.',
    });
  } else {
    const tempDisplay = `${convertTemp(current.temperature, unit)}°`;
    const windPhrase =
      wind.tier === 'unknown'
        ? 'dengeli bölgesel hava'
        : wind.tier === 'calm'
          ? 'sakin hava'
          : wind.tier === 'breezy'
            ? 'hafif esinti'
            : wind.tier === 'windy'
              ? 'sert esinti'
              : 'kuvvetli rüzgar';
    const dirPhrase = wind.compass ? ` (${wind.compass})` : '';
    candidates.push({
      id: 'steady-conditions',
      topic: 'outdoor',
      priority: 8,
      message: `${conditionTitle}, ${tempDisplay} ve ${windPhrase}${dirPhrase}.`,
    });
  }

  // Sort by priority and deduplicate by topic so recommendations never repeat
  const sorted = candidates.slice().sort((a, b) => a.priority - b.priority);
  const seenTopics = new Set<InsightTopic>();
  const rankedInsights: WeatherInsight[] = [];
  for (const item of sorted) {
    if (!seenTopics.has(item.topic)) {
      seenTopics.add(item.topic);
      rankedInsights.push(item);
    }
  }

  const actionGuidance = buildActionGuidance(bundle, temperature, precipitation, wind, uv, unit);

  return {
    conditionTitle,
    scene,
    watercolorCondition,
    adviceSentence,
    actionGuidance,
    temperature,
    precipitation,
    wind,
    uv,
    primaryInsight: rankedInsights[0],
    rankedInsights,
  };
}

export interface BestDryWindowMatch {
  startIndex: number;
  endIndex: number;
  startHHMM: string;
  endHHMM: string;
  lengthHours: number;
  daylightHours: number;
  avgApparentCelsius: number;
}

/**
 * Pure timezone-safe HH:MM extractor from ISO timestamp string (never uses Date/local TZ).
 */
export function extractTimeHHMM(timeIso: string): string {
  const tIndex = timeIso.indexOf('T');
  if (tIndex !== -1 && timeIso.length >= tIndex + 6) {
    const slice = timeIso.slice(tIndex + 1, tIndex + 6);
    if (/^\d{2}:\d{2}$/.test(slice)) {
      return slice;
    }
  }
  const match = timeIso.match(/(\d{2}:\d{2})/);
  return match ? match[1] : '00:00';
}

function addOneHourToHHMM(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const nextH = Number.isFinite(h) ? (h + 1) % 24 : 1;
  return `${String(nextH).padStart(2, '0')}:${mStr || '00'}`;
}

export function isDryComfortableHour(pt: HourlyPoint): boolean {
  if (
    pt.precipitationProbability === null ||
    pt.precipitationProbability > WEATHER_THRESHOLDS.precipDryCeilingPct
  ) {
    return false;
  }
  if ((pt.precipitation ?? 0) > 0.1) {
    return false;
  }
  if (pt.windSpeed === null || pt.windSpeed >= 28) {
    return false;
  }
  if (
    pt.apparentTemperature === null ||
    pt.apparentTemperature < WEATHER_THRESHOLDS.mildOutdoorMinCelsius ||
    pt.apparentTemperature > WEATHER_THRESHOLDS.mildOutdoorMaxCelsius
  ) {
    return false;
  }
  return true;
}

export function findBestDryWindow(
  hourly: readonly HourlyPoint[]
): BestDryWindowMatch | null {
  const windowHours = hourly.slice(0, 12);
  if (windowHours.length < 2) return null;

  const runs: BestDryWindowMatch[] = [];
  let runStart: number | null = null;

  const flushRun = (endIdx: number) => {
    if (runStart === null) return;
    const len = endIdx - runStart + 1;
    if (len >= 2) {
      let dayHours = 0;
      let feelsSum = 0;
      for (let i = runStart; i <= endIdx; i++) {
        if (windowHours[i].isDay) dayHours += 1;
        feelsSum += windowHours[i].apparentTemperature ?? 18;
      }
      const startHHMM = extractTimeHHMM(windowHours[runStart].timeIso);
      const endHHMM = addOneHourToHHMM(extractTimeHHMM(windowHours[endIdx].timeIso));
      runs.push({
        startIndex: runStart,
        endIndex: endIdx,
        startHHMM,
        endHHMM,
        lengthHours: len,
        daylightHours: dayHours,
        avgApparentCelsius: feelsSum / len,
      });
    }
    runStart = null;
  };

  for (let i = 0; i < windowHours.length; i++) {
    if (isDryComfortableHour(windowHours[i])) {
      if (runStart === null) runStart = i;
    } else {
      flushRun(i - 1);
    }
  }
  flushRun(windowHours.length - 1);

  if (runs.length === 0) return null;

  runs.sort((a, b) => {
    const aHasDay = a.daylightHours > 0 ? 1 : 0;
    const bHasDay = b.daylightHours > 0 ? 1 : 0;
    if (bHasDay !== aHasDay) return bHasDay - aHasDay;
    if (b.lengthHours !== a.lengthHours) return b.lengthHours - a.lengthHours;
    if (b.daylightHours !== a.daylightHours) return b.daylightHours - a.daylightHours;
    return a.startIndex - b.startIndex;
  });

  return runs[0];
}

/**
 * Produces a concise (<= ~80 char) Turkish best-dry-window line over the next 12 hours,
 * purely from ISO strings (TZ-independent).
 */
export function buildBestWindow(
  hourly: readonly HourlyPoint[],
  unit: TemperatureUnit = 'C'
): string | null {
  void unit;
  const windowHours = hourly.slice(0, 12);
  if (windowHours.length === 0) return null;

  const best = findBestDryWindow(windowHours);
  if (best) {
    const clothingHint =
      best.avgApparentCelsius < 15
        ? 'hafif ceket'
        : best.avgApparentCelsius < 20
          ? 'ince katman'
          : 'hafif giysi';
    return `En iyi kuru pencere ${best.startHHMM}–${best.endHHMM} · ${clothingHint}`;
  }

  let driest = windowHours[0];
  let driestScore = driest.precipitationProbability ?? 101;
  let driestMm = driest.precipitation ?? 999;

  for (let i = 1; i < windowHours.length; i++) {
    const candidate = windowHours[i];
    const prob = candidate.precipitationProbability ?? 101;
    const mm = candidate.precipitation ?? 999;
    const betterProb = prob < driestScore;
    const tiedProbLessMm = prob === driestScore && mm < driestMm;
    const tiedDaylight =
      prob === driestScore && mm === driestMm && candidate.isDay && !driest.isDay;
    if (betterProb || tiedProbLessMm || tiedDaylight) {
      driest = candidate;
      driestScore = prob;
      driestMm = mm;
    }
  }

  const hhmm = extractTimeHHMM(driest.timeIso);
  if (driest.precipitationProbability !== null) {
    return `Önümüzdeki 12 saatte kuru pencere yok; en az yağışlı saat ${hhmm} (%${Math.round(driest.precipitationProbability)})`;
  }
  return `Önümüzdeki 12 saatte kuru pencere yok; en uygun saat ${hhmm}`;
}
