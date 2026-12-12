import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { WeatherBundle, HourlyPoint, DailyForecast, SceneState } from '../../types/weather';
import {
  deriveScene,
  buildAdvice,
  describeSky,
  describeDailySky,
} from '../weatherLogicEngine';
import {
  assertCanvasCornersTransparent,
  LOOP_PERIOD_SEC,
  renderAnimatedSceneFrame,
  SceneSpriteBundle,
} from '../../watercolor/watercolorEngine';
import { mapSceneToCondition } from '../../watercolor/watercolorTypes';
import {
  DAY_PALETTE,
  NIGHT_PALETTE,
  getOklabLightness,
  resolveScenePalette,
} from '../../watercolor/oklab';
import {
  PAPER_THEMES,
  isPaperThemeId,
  resolveEffectiveSurfaceTone,
  resolveThemeMetaColor,
} from '../paperThemeService';
import { auditWeatherBundle } from '../weatherVerificationService';
import {
  buildIpSavedPlace,
  parseGeoJsPayload,
  parseIpWhoisPayload,
  requestRealGpsPosition,
} from '../geolocationService';
import { FLAGS, parseFlagsFromSearch } from '../../config/flags';
import { createTicker } from '../../watercolor/ticker';
import {
  createSceneBundleLruStore,
  estimateBundleBytes,
} from '../../watercolor/watercolorEngine';

function makeHourly(
  count: number,
  overrides: Partial<HourlyPoint> | ((idx: number) => Partial<HourlyPoint>) = {}
): HourlyPoint[] {
  return Array.from({ length: count }, (_, idx) => {
    const hour = (12 + idx) % 24;
    const base: HourlyPoint = {
      timeIso: `2026-06-15T${String(hour).padStart(2, '0')}:00`,
      hourLabel: `${String(hour).padStart(2, '0')}:00`,
      temperature: 20,
      apparentTemperature: 20,
      humidity: 55,
      precipitationProbability: 10,
      precipitation: 0,
      cloudCover: 20,
      weatherCode: 1,
      windSpeed: 10,
      isDay: hour >= 6 && hour <= 20,
    };
    const extra = typeof overrides === 'function' ? overrides(idx) : overrides;
    return { ...base, ...extra };
  });
}

function makeDaily(overrides: Partial<DailyForecast> = {}): DailyForecast[] {
  return [
    {
      dateIso: '2026-06-15',
      dayShort: 'Pzt',
      dayFull: 'Pazartesi',
      dateLabel: '15 Haz',
      weatherCode: 1,
      tempMax: 24,
      tempMin: 14,
      apparentTempMax: 24,
      apparentTempMin: 14,
      precipitationProbMax: 15,
      precipitationSum: 0,
      sunriseIso: '2026-06-15T05:30',
      sunsetIso: '2026-06-15T20:30',
      uvIndexMax: 5,
      windSpeedMax: 14,
      ...overrides,
    },
  ];
}

function makeBundle(overrides: Partial<WeatherBundle> = {}): WeatherBundle {
  const base: WeatherBundle = {
    place: {
      id: 'ist',
      name: 'İstanbul',
      country: 'Türkiye',
      latitude: 41.01,
      longitude: 28.98,
    },
    source: 'Open-Meteo',
    requestedLatitude: 41.01,
    requestedLongitude: 28.98,
    providerLatitude: 41.0,
    providerLongitude: 29.0,
    timezone: 'Europe/Istanbul',
    utcOffsetSeconds: 10800,
    elevation: 40,
    current: {
      temperature: 21,
      apparentTemperature: 21,
      humidity: 54,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 15,
      pressureMsl: 1015,
      weatherCode: 1,
      windSpeed: 11,
      windDirection: 45,
      windGusts: 16,
      isDay: true,
      timeIso: '2026-06-15T13:00',
    },
    hourly: makeHourly(24),
    daily: makeDaily(),
    yesterdayTempCelsius: 21,
    yesterdayMaxCelsius: 23,
    airQuality: {
      europeanAqi: 18,
      pm25: 6.4,
      pm10: 14.2,
      categoryLabel: 'İyi',
      fetchedAt: 1700000000000,
    },
    fetchedAt: 1700000000000,
  };

  return {
    ...base,
    ...overrides,
    current: { ...base.current, ...(overrides.current ?? {}) },
  };
}

test('deriveScene maps cloud 0% strictly to clear sky and zero precip', () => {
  const bundle = makeBundle({
    current: {
      temperature: 25,
      apparentTemperature: 26,
      humidity: 40,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 0,
      pressureMsl: 1018,
      weatherCode: 0,
      windSpeed: 6,
      windDirection: 90,
      windGusts: 9,
      isDay: true,
      timeIso: '2026-06-15T13:00',
    },
  });

  const scene = deriveScene(bundle);
  assert.equal(scene.cloud, 0);
  assert.equal(scene.precipIntensity, 0);
  assert.equal(scene.precipType, 'none');
  assert.equal(scene.paperTone, 'day');
  assert.equal(scene.tempTint, 'warm');
  assert.equal(mapSceneToCondition(scene), 'clear');
});

test('deriveScene handles rain, snow, storm, and night paperTone accurately', () => {
  const rainy = makeBundle({
    current: {
      temperature: 7,
      apparentTemperature: 4,
      humidity: 88,
      precipitation: 3.2,
      rain: 3.2,
      showers: 0,
      snowfall: 0,
      cloudCover: 92,
      pressureMsl: 1004,
      weatherCode: 63,
      windSpeed: 28,
      windDirection: 220,
      windGusts: 42,
      isDay: false,
      timeIso: '2026-01-15T23:30',
    },
  });

  const rainyScene = deriveScene(rainy);
  assert.equal(rainyScene.precipType, 'rain');
  assert.ok(rainyScene.precipIntensity >= 0.55);
  assert.equal(rainyScene.cloud, 0.92);
  assert.equal(rainyScene.paperTone, 'night');
  assert.equal(rainyScene.tempTint, 'cold');
  assert.equal(mapSceneToCondition(rainyScene), 'heavyRain');

  const snowy = makeBundle({
    current: {
      temperature: -2,
      apparentTemperature: -6,
      humidity: 85,
      precipitation: 1.8,
      rain: 0,
      showers: 0,
      snowfall: 1.8,
      cloudCover: 95,
      pressureMsl: 1008,
      weatherCode: 73,
      windSpeed: 15,
      windDirection: 10,
      windGusts: 24,
      isDay: true,
      timeIso: '2026-01-15T12:00',
    },
  });
  const snowyScene = deriveScene(snowy);
  assert.equal(snowyScene.precipType, 'snow');
  assert.equal(mapSceneToCondition(snowyScene), 'snowShowers');

  const storm = makeBundle({
    current: {
      temperature: 19,
      apparentTemperature: 19,
      humidity: 90,
      precipitation: 6.5,
      rain: 5,
      showers: 1.5,
      snowfall: 0,
      cloudCover: 100,
      pressureMsl: 998,
      weatherCode: 95,
      windSpeed: 48,
      windDirection: 270,
      windGusts: 68,
      isDay: true,
      timeIso: '2026-06-15T15:00',
    },
  });
  const stormScene = deriveScene(storm);
  assert.equal(stormScene.precipType, 'storm');
  assert.ok(stormScene.precipIntensity >= 0.8);
  assert.equal(mapSceneToCondition(stormScene), 'thunderstorms');
});

test('buildAdvice returns one natural Turkish sentence with 12h rain, feels-like, wind, UV, and yesterday comparison', () => {
  const wetColder = makeBundle({
    current: {
      temperature: 14,
      apparentTemperature: 11,
      humidity: 82,
      precipitation: 0.4,
      rain: 0.4,
      showers: 0,
      snowfall: 0,
      cloudCover: 85,
      pressureMsl: 1009,
      weatherCode: 61,
      windSpeed: 28,
      windDirection: 30,
      windGusts: 40,
      isDay: true,
      timeIso: '2026-05-10T11:00',
    },
    hourly: makeHourly(18, (idx) => ({
      precipitationProbability: idx < 12 ? 85 : 10,
      precipitation: idx < 6 ? 1.2 : 0, // sums to 7.2 mm inside next 12h
      windSpeed: 32,
    })),
    daily: makeDaily({ uvIndexMax: 7 }),
    yesterdayTempCelsius: 19,
  });

  const adviceC = buildAdvice(wetColder, 'C');
  assert.ok(adviceC.endsWith('.'), `Expected single sentence ending with period: ${adviceC}`);
  assert.equal(
    adviceC.split('. ').filter(Boolean).length,
    1,
    `Expected single Turkish sentence, got: ${adviceC}`
  );
  assert.match(adviceC, /dünden 5° daha soğuk/);
  assert.match(adviceC, /%85/);
  assert.match(adviceC, /7\.2 mm/);
  assert.match(adviceC, /11° hissedilen sıcaklık/);
  assert.match(adviceC, /UV 7/);
  assert.match(adviceC, /40 km\/sa/);

  const warmerHot = makeBundle({
    current: {
      temperature: 30,
      apparentTemperature: 33,
      humidity: 45,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 10,
      pressureMsl: 1014,
      weatherCode: 0,
      windSpeed: 12,
      windDirection: 180,
      windGusts: 18,
      isDay: true,
      timeIso: '2026-07-10T14:00',
    },
    hourly: makeHourly(16, { precipitationProbability: 5, precipitation: 0, windSpeed: 14 }),
    daily: makeDaily({ uvIndexMax: 9 }),
    yesterdayTempCelsius: 25,
  });

  const adviceWarmerC = buildAdvice(warmerHot, 'C');
  assert.match(adviceWarmerC, /dünden 5° daha sıcak/);
  assert.match(adviceWarmerC, /33° hissedilirken/);
  assert.match(adviceWarmerC, /UV indeksi 9/);

  const adviceWarmerF = buildAdvice(warmerHot, 'F');
  assert.match(adviceWarmerF, /dünden 9° daha sıcak/);
  assert.match(adviceWarmerF, /91° hissedilirken/);
});

test('watercolor self-check: draw(t) === draw(t + T) with zero per-frame allocation or vector painting', () => {
  type Op =
    | { type: 'setTransform'; args: number[] }
    | { type: 'clearRect'; args: number[] }
    | { type: 'save' }
    | { type: 'restore' }
    | { type: 'scale'; args: number[] }
    | { type: 'translate'; args: number[] }
    | { type: 'rotate'; args: number[] }
    | { type: 'alpha'; value: number }
    | { type: 'drawImage'; id: string; args: number[] };

  const forbiddenMethods = [
    'beginPath',
    'arc',
    'fill',
    'stroke',
    'createRadialGradient',
    'createLinearGradient',
    'moveTo',
    'lineTo',
    'quadraticCurveTo',
    'bezierCurveTo',
  ] as const;

  const makeMockSprite = (id: string): HTMLCanvasElement =>
    ({ __spriteId: id } as unknown as HTMLCanvasElement);

  const bundle: SceneSpriteBundle = {
    key: 'test-storm',
    dpr: 2,
    width: 252,
    height: 180,
    variant: 'hero',
    condition: 'thunderstorms',
    staticBase: makeMockSprite('staticBase'),
    treeSwaySheet: makeMockSprite('treeSwaySheet'),
    sunGlowSprite: makeMockSprite('sunGlowSprite'),
    cloudSprites: [makeMockSprite('cloud0'), makeMockSprite('cloud1')],
    cloudBands: [
      { yFrac: 0.25, w: 120, h: 48, cyclesPerLoop: 1, phaseOffset: 0.1, alphaScale: 0.8 },
      { yFrac: 0.34, w: 140, h: 52, cyclesPerLoop: 2, phaseOffset: 0.45, alphaScale: 0.9 },
    ],
    mistSprite: makeMockSprite('mistSprite'),
    precipTile: makeMockSprite('precipTile'),
    lightningSprite: makeMockSprite('lightningSprite'),
    leafSprite: makeMockSprite('leafSprite'),
  };

  const scene: SceneState = {
    cloud: 0.9,
    precipIntensity: 0.85,
    precipType: 'storm',
    isDay: true,
    sunElevation: 0.45,
    moonPhase: 0.25,
    moonIlluminationPct: 50,
    wind: 32,
    tempTint: 'mild',
    paperTone: 'day',
    weatherCode: 95,
  };

  const recordDraw = (tSec: number): Op[] => {
    const ops: Op[] = [];
    let currentAlpha = 1;
    const alphaStack: number[] = [];

    const mockCtx: Record<string, unknown> = {
      get globalAlpha() {
        return currentAlpha;
      },
      set globalAlpha(val: number) {
        currentAlpha = Math.round(val * 1e9) / 1e9;
        ops.push({ type: 'alpha', value: currentAlpha });
      },
      setTransform: (...args: number[]) => ops.push({ type: 'setTransform', args }),
      clearRect: (...args: number[]) => ops.push({ type: 'clearRect', args }),
      save: () => {
        alphaStack.push(currentAlpha);
        ops.push({ type: 'save' });
      },
      restore: () => {
        currentAlpha = alphaStack.pop() ?? 1;
        ops.push({ type: 'restore' });
      },
      scale: (...args: number[]) => ops.push({ type: 'scale', args }),
      translate: (...args: number[]) =>
        ops.push({ type: 'translate', args: args.map((v) => Math.round(v * 1e6) / 1e6) }),
      rotate: (...args: number[]) =>
        ops.push({ type: 'rotate', args: args.map((v) => Math.round(v * 1e6) / 1e6) }),
      drawImage: (img: { __spriteId?: string }, ...args: number[]) =>
        ops.push({
          type: 'drawImage',
          id: img.__spriteId ?? 'unknown',
          args: args.map((v) => Math.round(v * 1e6) / 1e6),
        }),
    };

    for (const bad of forbiddenMethods) {
      mockCtx[bad] = () => {
        throw new Error(`Forbidden per-frame painting method called: ${bad}`);
      };
    }

    renderAnimatedSceneFrame(
      mockCtx as unknown as CanvasRenderingContext2D,
      bundle,
      scene,
      tSec
    );
    return ops;
  };

  const sampleTimes = [0, 1.37, 6.25, 11.99, 18.4, 23.75];
  for (const t of sampleTimes) {
    const frameA = recordDraw(t);
    const frameB = recordDraw(t + LOOP_PERIOD_SEC);
    assert.ok(frameA.length > 0, 'Expected draw operations');
    assert.deepEqual(
      frameA,
      frameB,
      `Frame mismatch between t=${t} and t+T=${t + LOOP_PERIOD_SEC}`
    );
  }
});

test('describeSky single source of truth enforces cloud cover bands and aligns Hero + Şimdi + advice', () => {
  const bands: Array<[number, boolean, string, string]> = [
    [5, true, 'Açık', 'clear'],
    [5, false, 'Açık Gece', 'clear'],
    [20, true, 'Az Bulutlu', 'mainlyClear'],
    [50, true, 'Parçalı Bulutlu', 'partlyCloudy'],
    [80, true, 'Çok Bulutlu', 'cloudy'],
    [95, true, 'Kapalı', 'overcast'],
  ];

  for (const [cloudCover, isDay, expectedLabel, expectedIcon] of bands) {
    const res = describeSky({ weatherCode: 1, cloudCover, isDay });
    assert.equal(res.label, expectedLabel);
    assert.equal(res.iconKey, expectedIcon);
  }

  const bundle = makeBundle({
    current: {
      temperature: 18,
      apparentTemperature: 18,
      humidity: 55,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 45,
      pressureMsl: 1015,
      weatherCode: 1, // WMO says "mainly clear" while cloudCover 45% -> Parçalı Bulutlu everywhere
      windSpeed: 10,
      windDirection: 90,
      windGusts: 14,
      isDay: true,
      timeIso: '2026-06-15T13:00',
    },
    hourly: makeHourly(12, { weatherCode: 1, cloudCover: 45, precipitation: 0, isDay: true }),
  });

  const heroSky = describeSky(bundle);
  const nowHourSky = describeSky({
    weatherCode: bundle.hourly[0].weatherCode,
    cloudCover: bundle.hourly[0].cloudCover,
    isDay: bundle.hourly[0].isDay,
    precipitation: bundle.hourly[0].precipitation,
  });
  assert.equal(heroSky.label, 'Parçalı Bulutlu');
  assert.equal(heroSky.label, nowHourSky.label);
  assert.equal(heroSky.iconKey, nowHourSky.iconKey);

  const quietAdvice = buildAdvice(bundle, 'C');
  assert.match(quietAdvice, /parçalı bulutlu/i);
});

test('describeSky tracks lunar illumination threshold (<3% new moon vs crescent)', () => {
  const newMoon = describeSky({
    weatherCode: 0,
    cloudCover: 0,
    isDay: false,
    moonIlluminationPctOverride: 1.8,
  });
  assert.ok(newMoon.sceneParams.moonIlluminationPct < 3);

  const waxingCrescent = describeSky({
    weatherCode: 0,
    cloudCover: 0,
    isDay: false,
    moonIlluminationPctOverride: 24,
  });
  assert.ok(waxingCrescent.sceneParams.moonIlluminationPct >= 3);
});

test('describeDailySky differentiates 7-day rain amounts and weather codes with mm readout', () => {
  const drizzleDay = describeDailySky(makeDaily({ weatherCode: 51, precipitationSum: 0.4 })[0]);
  assert.equal(drizzleDay.label, 'Çisenti');
  assert.equal(drizzleDay.iconKey, 'drizzle');
  assert.equal(drizzleDay.precipMmText, '0.4 mm');

  const lightRainDay = describeDailySky(makeDaily({ weatherCode: 61, precipitationSum: 2.3 })[0]);
  assert.equal(lightRainDay.label, 'Hafif Yağmur');
  assert.equal(lightRainDay.iconKey, 'lightRain');
  assert.equal(lightRainDay.precipMmText, '2.3 mm');

  const modRainDay = describeDailySky(makeDaily({ weatherCode: 63, precipitationSum: 8.5 })[0]);
  assert.equal(modRainDay.label, 'Orta Yağmur');
  assert.equal(modRainDay.iconKey, 'heavyRain');
  assert.equal(modRainDay.precipMmText, '8.5 mm');

  const heavyRainDay = describeDailySky(makeDaily({ weatherCode: 65, precipitationSum: 19.0 })[0]);
  assert.equal(heavyRainDay.label, 'Şiddetli Yağmur');
  assert.equal(heavyRainDay.iconKey, 'heavyRain');
  assert.equal(heavyRainDay.precipMmText, '19.0 mm');

  const snowDay = describeDailySky(makeDaily({ weatherCode: 73, precipitationSum: 3.1 })[0]);
  assert.equal(snowDay.label, 'Kar');
  assert.equal(snowDay.iconKey, 'snow');

  const stormDay = describeDailySky(makeDaily({ weatherCode: 95, precipitationSum: 12.4 })[0]);
  assert.equal(stormDay.label, 'Fırtına');
  assert.equal(stormDay.iconKey, 'thunderstorms');
});

test('OKLab night palette preserves lightness hierarchy (moon > cloud > far hill > sky > trees) and smooth dusk blend', () => {
  const lMoon = getOklabLightness(NIGHT_PALETTE.moonCream);
  const lCloud = getOklabLightness(NIGHT_PALETTE.cloudFill);
  const lFarHill = getOklabLightness(NIGHT_PALETTE.farHill);
  const lSkyTop = getOklabLightness(NIGHT_PALETTE.skyTop);
  const lTrees = getOklabLightness(NIGHT_PALETTE.trees);

  assert.ok(lMoon > lCloud, `moon (${lMoon}) should be lighter than cloud (${lCloud})`);
  assert.ok(lCloud > lFarHill, `cloud (${lCloud}) should be lighter than farHill (${lFarHill})`);
  assert.ok(lFarHill > lSkyTop, `farHill (${lFarHill}) should be lighter than skyTop (${lSkyTop})`);
  assert.ok(lSkyTop > lTrees, `skyTop (${lSkyTop}) should be lighter than trees (${lTrees})`);

  const duskResolved = resolveScenePalette(0.02, true, 'clear');
  const dayResolved = resolveScenePalette(0.45, true, 'clear');
  assert.equal(dayResolved.skyTop, DAY_PALETTE.skyTop);
  assert.notEqual(duskResolved.skyHorizon, NIGHT_PALETTE.skyHorizon);
  assert.notEqual(duskResolved.skyHorizon, DAY_PALETTE.skyHorizon);
});

test('assertCanvasCornersTransparent passes only when all 4 corner pixels have alpha === 0', () => {
  const makeMockCanvas = (cornerAlphas: [number, number, number, number]): HTMLCanvasElement =>
    ({
      width: 48,
      height: 48,
      getContext: () => ({
        getImageData: (x: number, y: number) => {
          let a = 0;
          if (x === 0 && y === 0) a = cornerAlphas[0];
          else if (x === 47 && y === 0) a = cornerAlphas[1];
          else if (x === 0 && y === 47) a = cornerAlphas[2];
          else if (x === 47 && y === 47) a = cornerAlphas[3];
          return { data: new Uint8ClampedArray([0, 0, 0, a]) };
        },
      }),
    } as unknown as HTMLCanvasElement);

  assert.doesNotThrow(() =>
    assertCanvasCornersTransparent(makeMockCanvas([0, 0, 0, 0]), 'clean-sprite')
  );
  assert.throws(
    () => assertCanvasCornersTransparent(makeMockCanvas([0, 0, 255, 0]), 'opaque-tile'),
    /Opaque tile violation/
  );
});

test('paperThemeService resolves contrast-safe surfaceTone across auto and all curated atmospheric palettes', () => {
  assert.deepEqual(
    PAPER_THEMES.map((t) => t.id),
    ['auto', 'cream', 'apricot', 'sage', 'mist', 'indigo']
  );

  assert.equal(isPaperThemeId('sage'), true);
  assert.equal(isPaperThemeId('invalid-theme'), false);

  // Auto follows location's solar time-of-day tone
  assert.equal(resolveEffectiveSurfaceTone('auto', 'day'), 'day');
  assert.equal(resolveEffectiveSurfaceTone('auto', 'twilight'), 'twilight');
  assert.equal(resolveEffectiveSurfaceTone('auto', 'night'), 'night');

  // Fixed curated themes maintain readable contrast polarity regardless of location time
  assert.equal(resolveEffectiveSurfaceTone('cream', 'night'), 'day');
  assert.equal(resolveEffectiveSurfaceTone('apricot', 'night'), 'twilight');
  assert.equal(resolveEffectiveSurfaceTone('sage', 'night'), 'day');
  assert.equal(resolveEffectiveSurfaceTone('mist', 'night'), 'day');
  assert.equal(resolveEffectiveSurfaceTone('indigo', 'day'), 'night');
});

test('auditWeatherBundle verifies matching ECMWF & DWD models and flags grid drift, staleness, and thermal divergence', () => {
  const nowMs = 1700000100000;
  const freshBundle = makeBundle({ fetchedAt: nowMs - 60000, transferLatencyMs: 185 });
  const alignedSecondary = [
    {
      modelId: 'ecmwf_ifs025' as const,
      modelLabel: 'ECMWF IFS (0.25°)',
      authority: 'ECMWF',
      status: 'ok' as const,
      latencyMs: 140,
      temperatureC: 21.4,
      apparentTempC: 21.0,
      windSpeedKmh: 12,
      cloudCoverPct: 18,
      precipitationMm: 0,
      pressureHpa: 1015,
      weatherCode: 1,
      gridLatitude: 41.0,
      gridLongitude: 29.0,
      timeIso: '2026-06-15T13:00',
    },
    {
      modelId: 'icon_seamless' as const,
      modelLabel: 'DWD ICON Seamless',
      authority: 'DWD',
      status: 'ok' as const,
      latencyMs: 112,
      temperatureC: 20.8,
      apparentTempC: 20.5,
      windSpeedKmh: 10,
      cloudCoverPct: 16,
      precipitationMm: 0,
      pressureHpa: 1016,
      weatherCode: 1,
      gridLatitude: 41.0,
      gridLongitude: 29.0,
      timeIso: '2026-06-15T13:00',
    },
  ];

  const baseCtx = {
    geoState: 'granted' as const,
    isGeolocated: true,
    accuracyMeters: 25,
    gpsTimestampMs: nowMs - 65000,
    isSecureContext: true,
    isEmbedded: false,
    watchingGps: false,
    isOffline: false,
    nowMs,
  };

  const verifiedReport = auditWeatherBundle(freshBundle, alignedSecondary, baseCtx);
  assert.equal(verifiedReport.verdict, 'verified');
  assert.equal(verifiedReport.discrepancies.length, 0);
  assert.equal(verifiedReport.tempSpreadC, 0.6);
  assert.ok(verifiedReport.invariants.every((inv) => inv.status === 'pass'));

  // Divergent model + high grid drift should produce warning + exact discrepancy notices
  const driftedBundle = makeBundle({
    requestedLatitude: 41.01,
    requestedLongitude: 28.98,
    providerLatitude: 41.65,
    providerLongitude: 29.4,
    fetchedAt: nowMs - 60000,
  });
  const divergentSecondary = [
    { ...alignedSecondary[0], temperatureC: 26.2 }, // > 4C spread vs 21C
    alignedSecondary[1],
  ];
  const warningReport = auditWeatherBundle(driftedBundle, divergentSecondary, baseCtx);
  assert.equal(warningReport.verdict, 'warning');
  assert.ok(warningReport.gridOffsetKm > 40);
  assert.ok(warningReport.discrepancies.some((d) => d.id === 'grid-drift-fail'));
  assert.ok(warningReport.discrepancies.some((d) => d.id === 'model-temp-divergence'));

  // Expired TTL > 12 min marks verdict stale
  const staleBundle = makeBundle({ fetchedAt: nowMs - 15 * 60 * 1000 });
  const staleReport = auditWeatherBundle(staleBundle, alignedSecondary, baseCtx);
  assert.equal(staleReport.verdict, 'stale');
  assert.ok(staleReport.discrepancies.some((d) => d.id === 'ttl-expired'));
});

test('UI/UX design token system, PWA standalone viewport, and hand-pen SVG suite pass structural contract checks', () => {
  // 1. Dynamic PWA theme-color sync across all curated themes & solar polarities
  assert.equal(resolveThemeMetaColor('auto', 'day'), '#FBF8F1');
  assert.equal(resolveThemeMetaColor('auto', 'twilight'), '#F6EDE0');
  assert.equal(resolveThemeMetaColor('auto', 'night'), '#2B2622');
  assert.equal(resolveThemeMetaColor('indigo', 'day'), '#1E2436');
  assert.equal(resolveThemeMetaColor('sage', 'night'), '#EEF2EA');

  // 2. HTML PWA mobile viewport & iOS tags
  const rootDir = path.resolve(process.cwd());
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /name="theme-color"/);
  assert.match(html, /rel="apple-touch-icon"\s+href="\/apple-touch-icon\.png"/);

  // 3. CSS design tokens: unified radii, 44px button tokens, safe-area helpers, reduced motion
  const css = fs.readFileSync(path.join(rootDir, 'src/index.css'), 'utf8');
  for (const token of [
    '--radius-sheet',
    '--radius-card',
    '--radius-control',
    '--radius-chip',
    '.btn-almanac-primary',
    '.btn-almanac-secondary',
    '.btn-almanac-ghost',
    '.btn-almanac-icon',
    '.pt-safe',
    '.pb-safe',
    '.pb-mobile-nav',
    'prefers-reduced-motion',
  ]) {
    assert.ok(css.includes(token), `Missing design system token or rule: ${token}`);
  }

  // 4. Unified hand-pen SVG icon suite exports
  const glyphSource = fs.readFileSync(
    path.join(rootDir, 'src/components/WatercolorWeatherGlyph.tsx'),
    'utf8'
  );
  for (const iconName of [
    'SearchPenIcon',
    'PinPenIcon',
    'BookmarkPenIcon',
    'ClosePenIcon',
    'WindArrowPen',
    'LocatePenIcon',
    'RefreshPenIcon',
    'PalettePenIcon',
    'InstallPenIcon',
    'SunArcPenIcon',
    'ClockArcPenIcon',
    'CalendarLedgerPenIcon',
    'CompassNotesPenIcon',
  ]) {
    assert.ok(
      glyphSource.includes(`export function ${iconName}`),
      `Missing unified hand-pen icon export: ${iconName}`
    );
  }
});

test('requestRealGpsPosition executes two-stage high-accuracy -> coarse fallback on timeout, and skips fallback on denied', async () => {
  const stages: string[] = [];
  let calls = 0;

  const fallbackOutcome = await requestRealGpsPosition({
    isEmbedded: false,
    onStageChange: (stage) => stages.push(stage),
    getCurrentPosition: (success, error, options) => {
      calls += 1;
      if (options.enableHighAccuracy) {
        error({
          code: 3,
          message: 'Timeout expired',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        });
      } else {
        success({
          coords: {
            latitude: 41.0082,
            longitude: 28.9784,
            accuracy: 420,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
            toJSON: () => ({}),
          },
          timestamp: 1700000050000,
          toJSON: () => ({}),
        });
      }
    },
  });

  assert.equal(calls, 2);
  assert.deepEqual(stages, ['high_accuracy', 'coarse_fallback']);
  assert.equal(fallbackOutcome.status, 'granted');
  if (fallbackOutcome.status === 'granted') {
    assert.equal(fallbackOutcome.stage, 'coarse_fallback');
    assert.equal(fallbackOutcome.fix.accuracyMeters, 420);
    assert.equal(fallbackOutcome.fix.isCoarsePrecision, false);
  }

  // Permission denied on stage 1 must NOT trigger coarse fallback
  const deniedStages: string[] = [];
  let deniedCalls = 0;
  const deniedOutcome = await requestRealGpsPosition({
    isEmbedded: false,
    onStageChange: (stage) => deniedStages.push(stage),
    getCurrentPosition: (_success, error) => {
      deniedCalls += 1;
      error({
        code: 1,
        message: 'User denied Geolocation',
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
      });
    },
  });

  assert.equal(deniedCalls, 1);
  assert.deepEqual(deniedStages, ['high_accuracy']);
  assert.equal(deniedOutcome.status, 'denied');
});

test('IP geolocation parsers validate payloads and buildIpSavedPlace never claims hardware GPS', () => {
  const geoJsValid = parseGeoJsPayload({
    latitude: '41.0151',
    longitude: '28.9795',
    city: 'Istanbul',
    region: 'Istanbul',
    country: 'Turkey',
    timezone: 'Europe/Istanbul',
  });
  assert.ok(geoJsValid);
  assert.equal(geoJsValid.provider, 'GeoJS');
  assert.equal(geoJsValid.city, 'Istanbul');

  assert.equal(parseGeoJsPayload({ latitude: '0', longitude: '0' }), null);
  assert.equal(parseGeoJsPayload({ latitude: 'abc', longitude: '29' }), null);

  const ipWhoisValid = parseIpWhoisPayload({
    success: true,
    latitude: 39.9334,
    longitude: 32.8597,
    city: 'Ankara',
    region: 'Ankara',
    country: 'Turkey',
    timezone: { id: 'Europe/Istanbul' },
  });
  assert.ok(ipWhoisValid);
  assert.equal(ipWhoisValid.provider, 'IPWhois');
  assert.equal(ipWhoisValid.timezone, 'Europe/Istanbul');
  assert.equal(parseIpWhoisPayload({ success: false, latitude: 39.9, longitude: 32.8 }), null);

  const ipPlace = buildIpSavedPlace(ipWhoisValid);
  assert.equal(ipPlace.isGeolocated, false);
  assert.equal(ipPlace.locationSource, 'ip');
  assert.equal(ipPlace.name, 'Ankara');
});

test('auditWeatherBundle preserves honest IP provenance when locationSource is ip', () => {
  const nowMs = 1700000100000;
  const bundle = makeBundle({ fetchedAt: nowMs - 30000, transferLatencyMs: 120 });
  const report = auditWeatherBundle(bundle, [], {
    geoState: 'denied',
    isGeolocated: false,
    locationSource: 'ip',
    accuracyMeters: null,
    gpsTimestampMs: null,
    isSecureContext: true,
    isEmbedded: false,
    watchingGps: false,
    isOffline: false,
    nowMs,
  });

  assert.equal(report.gpsSummary.locationSource, 'ip');
  assert.equal(report.gpsSummary.isGeolocated, false);
  assert.equal(report.gpsSummary.accuracyMeters, null);
});

test('FLAGS parses ?flags=... once into a frozen read-only config object', () => {
  assert.deepEqual(FLAGS, {
    themeV2: true,
    ambientV2: true,
    scrubV2: true,
    artV2: true,
  });
  assert.equal(Object.isFrozen(FLAGS), true);

  const parsed = parseFlagsFromSearch('?flags=-scrubV2,-artV2,unknownFlag');
  assert.deepEqual(parsed, {
    themeV2: true,
    ambientV2: true,
    scrubV2: false,
    artV2: false,
  });
  assert.equal(Object.isFrozen(parsed), true);
  assert.throws(() => {
    (parsed as unknown as { themeV2: boolean }).themeV2 = false;
  }, TypeError);
});

test('shared animation ticker runs at most 1 rAF loop, caps per-subscriber FPS, and pauses on hidden/offscreen', () => {
  let nowMs = 0;
  let hidden = false;
  let nextId = 1;
  const scheduled = new Map<number, FrameRequestCallback>();
  let totalScheduled = 0;

  const ticker = createTicker({
    now: () => nowMs,
    isHidden: () => hidden,
    requestAnimationFrame: (cb) => {
      totalScheduled += 1;
      const id = nextId++;
      scheduled.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      scheduled.delete(id);
    },
  });

  const heroCalls: number[] = [];
  const vignetteCalls: number[] = [];
  const heroFn = (elapsed: number) => heroCalls.push(elapsed);
  const vignetteFn = (elapsed: number) => vignetteCalls.push(elapsed);

  const unsubHero = ticker.subscribe(heroFn, { maxFps: 30 });
  const unsubVignette = ticker.subscribe(vignetteFn, { maxFps: 24 });

  // Only ONE rAF loop active regardless of subscriber count
  assert.equal(scheduled.size, 1);
  assert.equal(ticker.getStats().rafLoops, 1);
  assert.equal(ticker.getStats().activeSubscribers, 2);

  // Step 1200ms at ~60Hz (16.666ms per tick)
  for (let i = 0; i < 72; i++) {
    nowMs += 1000 / 60;
    const batch = Array.from(scheduled.entries());
    scheduled.clear();
    assert.ok(batch.length <= 1, 'Expected at most 1 queued rAF callback per frame');
    for (const [, cb] of batch) cb(nowMs);
  }

  // At 60Hz (16.67ms), 30fps emits every 2nd tick (~36 calls) and 24fps emits every 3rd tick (~24 calls, <= 24fps cap)
  assert.ok(heroCalls.length >= 34 && heroCalls.length <= 38, `heroCalls=${heroCalls.length}`);
  assert.ok(
    vignetteCalls.length >= 22 &&
      vignetteCalls.length <= 31 &&
      vignetteCalls.length < heroCalls.length,
    `vignetteCalls=${vignetteCalls.length}, heroCalls=${heroCalls.length}`
  );
  assert.equal(ticker.getStats().rafLoops, 1);

  // Offscreen pause for both stops the rAF loop completely
  ticker.setSubscriberPaused(heroFn, true);
  assert.equal(ticker.getStats().rafLoops, 1);
  ticker.setSubscriberPaused(vignetteFn, true);
  assert.equal(ticker.getStats().rafLoops, 0);
  assert.equal(scheduled.size, 0);

  // Resuming preserves accumulated elapsed time rather than jumping ahead while paused
  nowMs += 5000;
  ticker.setSubscriberPaused(heroFn, false);
  assert.equal(ticker.getStats().rafLoops, 1);
  const prevElapsed = heroCalls[heroCalls.length - 1];
  const resumeBatch = Array.from(scheduled.entries());
  scheduled.clear();
  for (const [, cb] of resumeBatch) cb(nowMs);
  assert.ok(
    Math.abs(heroCalls[heroCalls.length - 1] - prevElapsed) < 0.1,
    'Resumed elapsedSec should continue from frozen value without paused gap'
  );

  unsubHero();
  unsubVignette();
  assert.equal(ticker.getStats().rafLoops, 0);
  assert.ok(totalScheduled > 1);
});

test('sceneBundleCache true LRU re-inserts on hit and evicts oldest entries past 24 MB budget', () => {
  const makeMockBundle = (id: string, pxWidth: number, pxHeight: number): SceneSpriteBundle => ({
    key: id,
    dpr: 2,
    width: pxWidth / 2,
    height: pxHeight / 2,
    variant: 'horizon',
    condition: 'clear',
    staticBase: { width: pxWidth, height: pxHeight } as unknown as HTMLCanvasElement,
    treeSwaySheet: null,
    sunGlowSprite: null,
    cloudSprites: [],
    cloudBands: [],
    mistSprite: null,
    precipTile: null,
    lightningSprite: null,
    leafSprite: null,
  });

  // 2000 x 1250 x 4 = 10,000,000 bytes (~9.54 MB) per bundle
  const b1 = makeMockBundle('b1', 2000, 1250);
  const b2 = makeMockBundle('b2', 2000, 1250);
  const b3 = makeMockBundle('b3', 2000, 1250);
  assert.equal(estimateBundleBytes(b1), 10_000_000);

  const lru = createSceneBundleLruStore(24 * 1024 * 1024);
  lru.set('b1', b1);
  lru.set('b2', b2);
  assert.deepEqual(lru.keys(), ['b1', 'b2']);

  // Hit on 'b1' re-inserts it at MRU end so 'b2' becomes oldest
  assert.equal(lru.get('b1'), b1);
  assert.deepEqual(lru.keys(), ['b2', 'b1']);

  // Adding 'b3' (total 30M > ~25.16M) evicts 'b2' and keeps 'b1' + 'b3'
  lru.set('b3', b3);
  assert.deepEqual(lru.keys(), ['b1', 'b3']);
  assert.ok(lru.stats().bytes <= 24 * 1024 * 1024);
});

test('performance safety-net contracts: React.memo wrappers, flicker guards, and no raw rAF in components', () => {
  const rootDir = path.resolve(process.cwd());
  for (const file of [
    'src/components/HourlySkyArc.tsx',
    'src/components/SevenDayLedger.tsx',
    'src/components/AtmosphericNotes.tsx',
    'src/components/AlmanacHeader.tsx',
    'src/components/SourceIntegrityCard.tsx',
    'src/components/MobileBottomNav.tsx',
  ]) {
    const src = fs.readFileSync(path.join(rootDir, file), 'utf8');
    assert.match(src, /\bmemo\(/, `Expected React.memo wrapper in ${file}`);
  }

  for (const file of [
    'src/components/WatercolorSkyStage.tsx',
    'src/components/WatercolorCanvasWidgets.tsx',
  ]) {
    const src = fs.readFileSync(path.join(rootDir, file), 'utf8');
    assert.doesNotMatch(src, /requestAnimationFrame/, `${file} must use shared ticker`);
    assert.match(src, /if \(canvas\.width !== targetW\)/, `${file} must guard canvas.width`);
    assert.match(src, /quantizeSceneCacheKey/, `${file} must key effects on quantizeSceneCacheKey`);
  }
});



