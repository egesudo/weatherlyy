import {
  CurrentWeather,
  DailyForecast,
  HourlyPoint,
  TemperatureUnit,
  WeatherBundle,
} from '../types/weather';
import {
  WatercolorCondition,
  mapWeatherCodeToCondition,
} from '../watercolor/watercolorTypes';
import {
  compassDirection,
  convertTemp,
  describeWeatherCode,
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
  watercolorCondition: WatercolorCondition;
  temperature: TemperatureAnalysis;
  precipitation: PrecipitationAnalysis;
  wind: WindAnalysis;
  uv: UvAnalysis;
  primaryInsight: WeatherInsight;
  rankedInsights: WeatherInsight[];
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

export function analyzeWeather(
  bundle: WeatherBundle,
  unit: TemperatureUnit
): WeatherInsightsReport {
  const { current, hourly, daily } = bundle;
  const today = daily[0];

  const { conditionTitle } = describeWeatherCode(current.weatherCode, current.isDay);
  const watercolorCondition = mapWeatherCodeToCondition(
    current.weatherCode,
    current.isDay,
    current.windSpeed ?? 0
  );

  const temperature = analyzeTemperature(current, hourly, today, unit);
  const precipitation = analyzePrecipitation(current, hourly, today);
  const wind = analyzeWind(current, hourly, today, unit);
  const uv = analyzeUv(today, current.isDay);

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

  return {
    conditionTitle,
    watercolorCondition,
    temperature,
    precipitation,
    wind,
    uv,
    primaryInsight: rankedInsights[0],
    rankedInsights,
  };
}
