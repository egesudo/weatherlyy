import assert from 'node:assert/strict';
import test from 'node:test';
import { SavedPlace } from '../../types/weather';
import {
  buildGpsSavedPlace,
  shouldAcceptWatchUpdate,
  validateGpsPosition,
} from '../geolocationService';
import {
  HttpFetchError,
  fetchAirQualitySummary,
  fetchWeatherForPlace,
  getEndpointHealthSnapshot,
  patchCachedWeatherAirQuality,
  readCachedWeather,
  resetEndpointHealth,
  writeCachedWeather,
} from '../weatherApi';
import { analyzeWeather } from '../weatherLogicEngine';
import {
  auditWeatherBundle,
  fetchCrossModelObservations,
  resetCrossModelCacheForTests,
} from '../weatherVerificationService';

const SAMPLE_PLACE: SavedPlace = {
  id: 'ist-kadikoy',
  name: 'Kadıköy, İstanbul',
  country: 'Türkiye',
  latitude: 40.9901,
  longitude: 29.0291,
  isGeolocated: true,
  locationSource: 'gps',
  gpsAccuracyMeters: 18,
  gpsTimestampMs: 1_700_000_000_000,
};

function makeOpenMeteoPayload(lat = 40.99, lon = 29.03, temp = 18.4, code = 2) {
  const times: string[] = [];
  const temps: number[] = [];
  const apparent: number[] = [];
  const humidity: number[] = [];
  const precipProb: number[] = [];
  const precip: number[] = [];
  const codes: number[] = [];
  const clouds: number[] = [];
  const winds: number[] = [];

  for (let dayOffset = -1; dayOffset <= 1; dayOffset++) {
    const dayNum = 15 + dayOffset;
    const dateStr = `2026-06-${String(dayNum).padStart(2, '0')}`;
    for (let h = 0; h < 24; h++) {
      times.push(`${dateStr}T${String(h).padStart(2, '0')}:00`);
      temps.push(temp + (h >= 12 && h <= 16 ? 2 : -2));
      apparent.push(temp + 1);
      humidity.push(60);
      precipProb.push(h === 16 ? 70 : 15);
      precip.push(h === 16 ? 1.2 : 0);
      codes.push(h === 16 ? 61 : code);
      clouds.push(40);
      winds.push(14);
    }
  }

  const dailyTimes = [
    '2026-06-14',
    '2026-06-15',
    '2026-06-16',
    '2026-06-17',
    '2026-06-18',
    '2026-06-19',
    '2026-06-20',
    '2026-06-21',
  ];

  return {
    latitude: lat,
    longitude: lon,
    utc_offset_seconds: 10800,
    timezone: 'Europe/Istanbul',
    elevation: 28,
    current: {
      time: '2026-06-15T13:00',
      temperature_2m: temp,
      apparent_temperature: temp - 0.5,
      relative_humidity_2m: 58,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      weather_code: code,
      cloud_cover: 35,
      pressure_msl: 1014,
      wind_speed_10m: 16,
      wind_direction_10m: 45,
      wind_gusts_10m: 26,
      is_day: 1,
    },
    hourly: {
      time: times,
      temperature_2m: temps,
      apparent_temperature: apparent,
      relative_humidity_2m: humidity,
      precipitation_probability: precipProb,
      precipitation: precip,
      weather_code: codes,
      cloud_cover: clouds,
      wind_speed_10m: winds,
    },
    daily: {
      time: dailyTimes,
      weather_code: dailyTimes.map(() => code),
      temperature_2m_max: dailyTimes.map(() => temp + 4),
      temperature_2m_min: dailyTimes.map(() => temp - 6),
      apparent_temperature_max: dailyTimes.map(() => temp + 4),
      apparent_temperature_min: dailyTimes.map(() => temp - 7),
      sunrise: dailyTimes.map((d) => `${d}T05:30`),
      sunset: dailyTimes.map((d) => `${d}T20:35`),
      precipitation_probability_max: dailyTimes.map(() => 65),
      precipitation_sum: dailyTimes.map(() => 1.2),
      wind_speed_10m_max: dailyTimes.map(() => 24),
      uv_index_max: dailyTimes.map(() => 6),
    },
  };
}

function makeWttrPayload(lat = 40.99, lon = 29.03) {
  const slotHours = ['0', '300', '600', '900', '1200', '1500', '1800', '2100'];
  const todayIso = new Date().toISOString().slice(0, 10);
  const makeDay = (offset: number) => {
    const dt = new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    return {
      date: dt,
      maxtempC: '21',
      mintempC: '12',
      uvIndex: '4',
      astronomy: [{ sunrise: '05:32 AM', sunset: '08:31 PM' }],
      hourly: slotHours.map((time) => ({
        time,
        tempC: '17',
        FeelsLikeC: '16',
        humidity: '72',
        chanceofrain: '65',
        precipMM: '0.9',
        windspeedKmph: '19',
        cloudcover: '68',
        weatherCode: '296', // Light rain -> WMO 61
      })),
    };
  };

  return {
    nearest_area: [{ latitude: String(lat), longitude: String(lon) }],
    current_condition: [
      {
        temp_C: '17',
        FeelsLikeC: '16',
        humidity: '74',
        precipMM: '0.6',
        cloudcover: '70',
        pressure: '1011',
        weatherCode: '296',
        windspeedKmph: '22',
        winddirDegree: '60',
      },
    ],
    weather: [makeDay(0), makeDay(1), makeDay(2)],
    _refDate: todayIso,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installLocalStorageMock() {
  const store = new Map<string, string>();
  const prev = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  return () => {
    if (prev === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = prev;
    }
  };
}

test('Aşama 1 — Konum, koordinat sınırı ve GPS hareket doğrulaması', async () => {
  resetEndpointHealth();
  let calls = 0;

  await assert.rejects(
    () =>
      fetchWeatherForPlace(
        { ...SAMPLE_PLACE, latitude: 95.5 },
        undefined,
        true,
        {
          deps: {
            fetchImpl: async () => {
              calls += 1;
              return jsonResponse({});
            },
          },
        }
      ),
    (err: unknown) => err instanceof HttpFetchError && err.status === 400 && !err.retryable
  );
  assert.equal(calls, 0, 'Geçersiz koordinatta ağ isteği atılmamalı');

  // Provider grid mismatch (> 2 deg) must reject cleanly with 422 without extra retry
  await assert.rejects(
    () =>
      fetchWeatherForPlace(SAMPLE_PLACE, undefined, true, {
        deps: {
          bypassCircuitBreaker: true,
          retryDelayMs: 1,
          fetchImpl: async (url) => {
            const u = String(url);
            if (u.includes('api.open-meteo.com')) {
              return jsonResponse(makeOpenMeteoPayload(10.0, 10.0));
            }
            return jsonResponse({ error: true }, 500);
          },
        },
      }),
    (err: unknown) => err instanceof HttpFetchError
  );

  const validFix = validateGpsPosition({
    coords: {
      latitude: 40.9901,
      longitude: 29.0291,
      accuracy: 24,
      altitude: 31.4,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({}),
    },
    timestamp: 1_700_000_000_000,
    toJSON: () => ({}),
  });
  assert.ok(validFix);
  assert.equal(validFix.isCoarsePrecision, false);
  assert.equal(validFix.altitudeMeters, 31);

  const immediatePlace = buildGpsSavedPlace(validFix, null);
  assert.equal(immediatePlace.isGeolocated, true);
  assert.equal(immediatePlace.locationSource, 'gps');
  assert.match(immediatePlace.name, /40\.99° K/);

  const nearbyFix = { ...validFix, latitude: 40.992 }; // ~210m (< 1500m)
  assert.equal(shouldAcceptWatchUpdate(validFix, nearbyFix).accept, false);
  const farFix = { ...validFix, latitude: 41.02 }; // > 3km (> 1500m)
  assert.equal(shouldAcceptWatchUpdate(validFix, farFix).accept, true);
});

test('Aşama 2 — Çok kaynaklı ücretsiz API zinciri (Open-Meteo -> ECMWF -> wttr.in) ve önbellek şeması', async () => {
  resetEndpointHealth();
  const restoreStorage = installLocalStorageMock();
  try {
    // 1. Primary Open-Meteo success
    const primaryBundle = await fetchWeatherForPlace(SAMPLE_PLACE, undefined, true, {
      deps: {
        retryDelayMs: 1,
        fetchImpl: async () => jsonResponse(makeOpenMeteoPayload()),
      },
    });
    assert.equal(primaryBundle.source, 'Open-Meteo');
    assert.equal(primaryBundle.usedFallback, false);
    assert.equal(primaryBundle.hourly.length, 24);
    assert.equal(primaryBundle.daily.length, 7);

    // 2. Primary 503 -> Open-Meteo ECMWF fallback
    const ecmwfBundle = await fetchWeatherForPlace(SAMPLE_PLACE, undefined, true, {
      deps: {
        bypassCircuitBreaker: true,
        retryDelayMs: 1,
        fetchImpl: async (url) => {
          const u = String(url);
          if (u.includes('models=ecmwf_ifs025')) {
            return jsonResponse(makeOpenMeteoPayload(40.99, 29.03, 17.9, 3));
          }
          return jsonResponse({ reason: 'primary overloaded' }, 503);
        },
      },
    });
    assert.equal(ecmwfBundle.source, 'Open-Meteo ECMWF');
    assert.equal(ecmwfBundle.usedFallback, true);
    assert.equal(ecmwfBundle.current.temperature, 17.9);

    // 3. Both Open-Meteo endpoints fail -> independent wttr.in fallback
    const wttrBundle = await fetchWeatherForPlace(SAMPLE_PLACE, undefined, true, {
      deps: {
        bypassCircuitBreaker: true,
        retryDelayMs: 1,
        fetchImpl: async (url) => {
          const u = String(url);
          if (u.includes('wttr.in')) {
            return jsonResponse(makeWttrPayload());
          }
          return jsonResponse({ error: true }, 503);
        },
      },
    });
    assert.equal(wttrBundle.source, 'wttr.in');
    assert.equal(wttrBundle.usedFallback, true);
    assert.equal(wttrBundle.current.weatherCode, 61);
    assert.ok(wttrBundle.hourly.length > 0);
    assert.ok(wttrBundle.daily.length >= 3);

    // Cache accepts fallback sources + async AQI patch updates cache seamlessly
    writeCachedWeather(wttrBundle);
    const cachedWttr = readCachedWeather(SAMPLE_PLACE.id);
    assert.ok(cachedWttr);
    assert.equal(cachedWttr.source, 'wttr.in');

    patchCachedWeatherAirQuality(SAMPLE_PLACE.id, wttrBundle.fetchedAt, {
      europeanAqi: 22,
      pm25: 8.4,
      pm10: 15.1,
      categoryLabel: 'Makul',
      fetchedAt: Date.now(),
    });
    const patched = readCachedWeather(SAMPLE_PLACE.id);
    assert.equal(patched?.airQuality?.europeanAqi, 22);

    // Circuit health snapshot recovers after reset
    assert.equal(getEndpointHealthSnapshot()['open-meteo-forecast'], 'cooldown');
    resetEndpointHealth();
    assert.equal(getEndpointHealthSnapshot()['open-meteo-forecast'], 'healthy');
  } finally {
    restoreStorage();
  }
});

test('Aşama 3 — Çapraz model dedupe bütünlüğü ve konuma özel aksiyon önerileri', async () => {
  resetCrossModelCacheForTests();
  let networkCount = 0;

  const mockCrossFetch: typeof fetch = async (url) => {
    networkCount += 1;
    await new Promise((r) => setTimeout(r, 10));
    const u = String(url);
    const isEcmwf = u.includes('ecmwf_ifs025');
    return jsonResponse({
      latitude: 40.99,
      longitude: 29.03,
      current: {
        time: '2026-06-15T13:00',
        temperature_2m: isEcmwf ? 18.2 : 18.6,
        apparent_temperature: 17.8,
        precipitation: 0,
        weather_code: 2,
        cloud_cover: 40,
        pressure_msl: 1014,
        wind_speed_10m: 14,
      },
    });
  };

  // Two simultaneous calls must deduplicate into 1 ECMWF + 1 DWD ICON request (2 fetches, not 4)
  const [m1, m2] = await Promise.all([
    fetchCrossModelObservations(SAMPLE_PLACE.latitude, SAMPLE_PLACE.longitude, {
      fetchImpl: mockCrossFetch,
    }),
    fetchCrossModelObservations(SAMPLE_PLACE.latitude, SAMPLE_PLACE.longitude, {
      fetchImpl: mockCrossFetch,
    }),
  ]);
  assert.equal(networkCount, 2, 'Eşzamanlı çapraz model istekleri tekilleştirilmeli');
  assert.equal(m1.length, 2);
  assert.equal(m2[0].status, 'ok');
  assert.equal(m2[1].status, 'ok');

  const bundle = await fetchWeatherForPlace(SAMPLE_PLACE, undefined, true, {
    deps: {
      bypassCircuitBreaker: true,
      retryDelayMs: 1,
      fetchImpl: async (url) => {
        if (String(url).includes('wttr.in')) return jsonResponse(makeWttrPayload());
        return jsonResponse({}, 503);
      },
    },
  });

  const report = auditWeatherBundle(bundle, m1, {
    geoState: 'granted',
    isGeolocated: true,
    locationSource: 'gps',
    accuracyMeters: 18,
    gpsTimestampMs: Date.now() - 10_000,
    isSecureContext: true,
    isEmbedded: false,
    watchingGps: false,
    isOffline: false,
  });

  assert.equal(report.models[0].modelId, 'wttr_in');
  assert.ok(report.discrepancies.some((d) => d.id === 'fallback-provider-active'));

  // ActionGuidance produces location-grounded Turkish guidance across rain/wind/clothing
  const insights = analyzeWeather(bundle, 'C');
  assert.match(insights.actionGuidance.locationActionSummary, /Kadıköy, İstanbul/);
  assert.ok(insights.actionGuidance.precipitationTip.length > 15);
  assert.ok(insights.actionGuidance.windOutdoorTip.length > 15);
  assert.ok(insights.actionGuidance.clothingTip.length > 15);
});

test('Aşama 4 — Hata (4xx fast-fail), retry ve gecikme (non-blocking AQI + stale cache) optimizasyon testleri', async () => {
  resetEndpointHealth();
  const restoreStorage = installLocalStorageMock();
  try {
    // 1. 4xx deterministic error must fail fast with 1 attempt per endpoint (no retry sleep)
    const perUrlAttempts: Record<string, number> = {};
    const fastStart = Date.now();
    await assert.rejects(() =>
      fetchWeatherForPlace(SAMPLE_PLACE, undefined, true, {
        deps: {
          bypassCircuitBreaker: true,
          retryDelayMs: 150,
          fetchImpl: async (url) => {
            const key = String(url).includes('wttr.in')
              ? 'wttr'
              : String(url).includes('ecmwf')
                ? 'ecmwf'
                : 'primary';
            perUrlAttempts[key] = (perUrlAttempts[key] ?? 0) + 1;
            return jsonResponse({ error: 'bad request' }, 400);
          },
        },
      })
    );
    const fastElapsed = Date.now() - fastStart;
    assert.deepEqual(perUrlAttempts, { primary: 1, ecmwf: 1, wttr: 1 });
    assert.ok(fastElapsed < 120, `4xx hatası retry beklemeden hızlı başarısız olmalı (${fastElapsed} ms)`);

    // 2. Transient 429 retries once and succeeds on second attempt
    let attemptNum = 0;
    const retriedBundle = await fetchWeatherForPlace(SAMPLE_PLACE, undefined, true, {
      deps: {
        bypassCircuitBreaker: true,
        retryDelayMs: 5,
        fetchImpl: async () => {
          attemptNum += 1;
          if (attemptNum === 1) return jsonResponse({ error: 'rate limit' }, 429);
          return jsonResponse(makeOpenMeteoPayload());
        },
      },
    });
    assert.equal(attemptNum, 2);
    assert.equal(retriedBundle.source, 'Open-Meteo');

    // 3. Primary forecast does NOT wait on AQI at all
    const lagStart = Date.now();
    const fastForecast = await fetchWeatherForPlace(SAMPLE_PLACE, undefined, true, {
      deps: {
        bypassCircuitBreaker: true,
        fetchImpl: async (url) => {
          assert.ok(!String(url).includes('air-quality-api'), 'Ana tahmin AQI isteğiyle birleşik beklememeli');
          return jsonResponse(makeOpenMeteoPayload());
        },
      },
    });
    const lagElapsed = Date.now() - lagStart;
    assert.equal(fastForecast.airQuality, null);
    assert.ok(lagElapsed < 80, `Ana tahmin gecikmesiz dönmeli (${lagElapsed} ms)`);

    // Independent AQI call succeeds or degrades silently to null without throwing
    const aqiOk = await fetchAirQualitySummary(SAMPLE_PLACE.latitude, SAMPLE_PLACE.longitude, undefined, {
      bypassCircuitBreaker: true,
      fetchImpl: async () =>
        jsonResponse({ current: { european_aqi: 16, pm2_5: 5.2, pm10: 11.4 } }),
    });
    assert.equal(aqiOk?.europeanAqi, 16);
    assert.equal(aqiOk?.categoryLabel, 'İyi');

    const aqiFail = await fetchAirQualitySummary(
      SAMPLE_PLACE.latitude,
      SAMPLE_PLACE.longitude,
      undefined,
      {
        bypassCircuitBreaker: true,
        retryDelayMs: 1,
        fetchImpl: async () => jsonResponse({}, 503),
      }
    );
    assert.equal(aqiFail, null);

    // 4. Stale cache fallback saves the user when every live service fails
    writeCachedWeather({ ...retriedBundle, fetchedAt: Date.now() - 45 * 60 * 1000 });
    const staleSaved = await fetchWeatherForPlace(SAMPLE_PLACE, undefined, true, {
      allowStaleFallback: true,
      deps: {
        bypassCircuitBreaker: true,
        retryDelayMs: 1,
        fetchImpl: async () => jsonResponse({}, 503),
      },
    });
    assert.equal(staleSaved.isStale, true);
    assert.equal(staleSaved.usedFallback, true);
  } finally {
    resetEndpointHealth();
    restoreStorage();
  }
});
