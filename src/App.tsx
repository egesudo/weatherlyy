import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlmanacHeader } from './components/AlmanacHeader';
import { ArtErrorBoundary } from './components/ArtErrorBoundary';
import { AtmosphericNotes } from './components/AtmosphericNotes';
import { FunctionalStateBanner } from './components/FunctionalStateBanner';
import { HourlySkyArc } from './components/HourlySkyArc';
import { HeroConditionSubtitle, HeroReadout } from './components/HeroReadout';
import { MobileBottomNav, MobileSectionId } from './components/MobileBottomNav';
import { PaperTextureLayer } from './components/PaperTextureLayer';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ScrubThemeAndDebugDriver } from './components/ScrubThemeAndDebugDriver';
import { SevenDayLedger } from './components/SevenDayLedger';
import { UpdateNotice } from './components/UpdateNotice';
import { WatercolorHeroIllustration } from './components/WatercolorCanvasWidgets';
import { WatercolorSkyStage } from './components/WatercolorSkyStage';
import {
  BookmarkPenIcon,
  ClosePenIcon,
  LocatePenIcon,
  PinPenIcon,
  RefreshPenIcon,
  SearchPenIcon,
} from './components/WatercolorWeatherGlyph';
import { FLAGS } from './config/flags';
import { scrubStore } from './state/scrubStore';
import { buildHourlyScenes, incrementAppRender } from './watercolor/scrubScene';
import { mapSceneToCondition } from './watercolor/watercolorTypes';
import {
  GpsStage,
  buildGpsSavedPlace,
  buildIpSavedPlace,
  fetchApproximateIpLocation,
  inspectGeolocationState,
  isEmbeddedIframe,
  isSecureLocationContext,
  logDiagnostic,
  requestRealGpsPosition,
  reverseGeocodeCoordinates,
  shouldAcceptWatchUpdate,
  startGpsWatch,
  subscribeGeolocationPermissionChanges,
} from './services/geolocationService';
import {
  CACHE_FRESH_MS,
  convertTemp,
  fetchAirQualitySummary,
  fetchSavedPlacesSnapshots,
  fetchWeatherForPlace,
  formatCoordinates,
  formatLocalClock,
  formatLocalDate,
  formatUpdatedTime,
  getAtmosphereTheme,
  isCacheFresh,
  isWeatherDataOlderThanStaleLimit,
  loadActivePlaceId,
  loadSavedPlaces,
  loadUnitPreference,
  patchCachedWeatherAirQuality,
  persistActivePlaceId,
  persistSavedPlaces,
  persistUnitPreference,
  readCachedWeather,
  writeCachedWeather,
} from './services/weatherApi';
import {
  loadPaperTheme,
  persistPaperTheme,
  resolveEffectiveSurfaceTone,
  resolveThemeMetaColor,
} from './services/paperThemeService';
import {
  clearSkyThemeVars,
  createThemeController,
} from './services/skyThemeService';
import {
  auditWeatherBundle,
  fetchCrossModelObservations,
} from './services/weatherVerificationService';
import { analyzeWeather, describeSky } from './services/weatherLogicEngine';
import {
  GeolocationStatusState,
  ModelObservation,
  PaperThemeId,
  SavedPlace,
  SceneState,
  TemperatureUnit,
  ValidatedGpsFix,
  WeatherBundle,
} from './types/weather';

const FALLBACK_SCENE: SceneState = {
  cloud: 0.2,
  precipIntensity: 0,
  precipType: 'none',
  isDay: true,
  sunElevation: 0.45,
  moonPhase: 0.25,
  moonIlluminationPct: 50,
  wind: 4,
  tempTint: 'mild',
  paperTone: 'day',
  weatherCode: 1,
};

const loadIconDebugGrid = () =>
  import('./components/IconDebugGrid').then((m) => ({ default: m.IconDebugGrid }));
const loadSkyThemeDebugGrid = () =>
  import('./components/SkyThemeDebugGrid').then((m) => ({ default: m.SkyThemeDebugGrid }));
const loadAmbientDebugView = () =>
  import('./components/AmbientDebugView').then((m) => ({ default: m.AmbientDebugView }));
const loadCitySearchOverlay = () =>
  import('./components/CitySearchOverlay').then((m) => ({
    default: m.CitySearchOverlay,
  }));
const loadVerificationInspectorModal = () =>
  import('./components/VerificationInspectorModal').then((m) => ({
    default: m.VerificationInspectorModal,
  }));
const loadLocationPermissionSheet = () =>
  import('./components/LocationPermissionSheet').then((m) => ({
    default: m.LocationPermissionSheet,
  }));

const LazyIconDebugGrid = lazy(loadIconDebugGrid);
const LazySkyThemeDebugGrid = lazy(loadSkyThemeDebugGrid);
const LazyAmbientDebugView = lazy(loadAmbientDebugView);
const LazyCitySearchOverlay = lazy(loadCitySearchOverlay);
const LazyVerificationInspectorModal = lazy(loadVerificationInspectorModal);
const LazyLocationPermissionSheet = lazy(loadLocationPermissionSheet);

const DevPerfOverlay = import.meta.env.DEV
  ? lazy(() =>
      import('./components/PerfOverlay').then((m) => ({ default: m.PerfOverlay }))
    )
  : null;
const DevA11yAuditOverlay = import.meta.env.DEV
  ? lazy(() =>
      import('./components/A11yAuditOverlay').then((m) => ({
        default: m.A11yAuditOverlay,
      }))
    )
  : null;
const DevSoakDebugRunner = import.meta.env.DEV
  ? lazy(() =>
      import('./components/SoakDebugRunner').then((m) => ({
        default: m.SoakDebugRunner,
      }))
    )
  : null;

export default function App() {
  incrementAppRender();
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>(() => loadSavedPlaces());
  const [activePlace, setActivePlace] = useState<SavedPlace | null>(() => {
    const initialList = loadSavedPlaces();
    const activeId = loadActivePlaceId(initialList);
    if (!activeId) return initialList[0] ?? null;
    return initialList.find((p) => p.id === activeId) ?? initialList[0] ?? null;
  });
  const [unit, setUnit] = useState<TemperatureUnit>(() => loadUnitPreference());

  const [weather, setWeather] = useState<WeatherBundle | null>(() =>
    activePlace ? readCachedWeather(activePlace.id) : null
  );
  const [loading, setLoading] = useState<boolean>(() =>
    activePlace ? !readCachedWeather(activePlace.id) : false
  );
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [isCachedData, setIsCachedData] = useState<boolean>(() => {
    if (!activePlace) return false;
    const cached = readCachedWeather(activePlace.id);
    return Boolean(cached && !isCacheFresh(cached));
  });
  const [justRefreshedAt, setJustRefreshedAt] = useState<number | null>(null);

  const [apiError, setApiError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [geoState, setGeoState] = useState<GeolocationStatusState>('not_requested');
  const [geoBannerDismissed, setGeoBannerDismissed] = useState<boolean>(false);
  const [gpsUpdatedNotice, setGpsUpdatedNotice] = useState<boolean>(false);
  const [locating, setLocating] = useState<boolean>(false);
  const [gpsStage, setGpsStage] = useState<GpsStage | null>(null);
  const [locatingIp, setLocatingIp] = useState<boolean>(false);
  const [ipLocationError, setIpLocationError] = useState<string | null>(null);
  const [permissionGuideOpen, setPermissionGuideOpen] = useState<boolean>(false);
  const [watchingGps, setWatchingGps] = useState<boolean>(false);
  const [activeGpsFix, setActiveGpsFix] = useState<ValidatedGpsFix | null>(null);
  const [lastWorkingPlace, setLastWorkingPlace] = useState<SavedPlace | null>(() =>
    activePlace && readCachedWeather(activePlace.id) ? activePlace : null
  );
  const [clockTick, setClockTick] = useState<number>(0);

  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [savedTemps, setSavedTemps] = useState<Record<string, number>>({});
  const [secondaryModels, setSecondaryModels] = useState<ModelObservation[]>([]);
  const [verifyingModels, setVerifyingModels] = useState<boolean>(false);
  const [verificationInspectorOpen, setVerificationInspectorOpen] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const [soakSceneOverride, setSoakSceneOverride] = useState<SceneState | null>(null);
  const [activeMobileSection, setActiveMobileSection] = useState<MobileSectionId>('now');
  const [locationDispatchSeq, setLocationDispatchSeq] = useState<number>(0);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const verificationAbortRef = useRef<AbortController | null>(null);
  const gpsPipelineAbortRef = useRef<AbortController | null>(null);
  const lastAcceptedGpsFixRef = useRef<ValidatedGpsFix | null>(null);
  const forceGpsWeatherRefreshRef = useRef<boolean>(false);
  const lastAnnouncedFetchedAtRef = useRef<number | null>(weather?.fetchedAt ?? null);
  const unitRef = useRef<TemperatureUnit>(unit);
  unitRef.current = unit;
  const activePlaceRef = useRef<SavedPlace | null>(activePlace);
  activePlaceRef.current = activePlace;
  const geoStateRef = useRef<GeolocationStatusState>(geoState);

  useEffect(() => {
    geoStateRef.current = geoState;
  }, [geoState]);

  // Stale-while-revalidate weather loader with 12-minute TTL & AbortController
  const loadPlaceWeather = useCallback(
    async (place: SavedPlace, options?: { manualRefresh?: boolean; signal?: AbortSignal }) => {
      const rawCached = readCachedWeather(place.id);
      const coordMatchesCache =
        Boolean(rawCached) &&
        Math.abs(rawCached!.requestedLatitude - place.latitude) < 0.004 &&
        Math.abs(rawCached!.requestedLongitude - place.longitude) < 0.004;
      const cached = coordMatchesCache ? rawCached : null;
      const fresh = isCacheFresh(cached);

      if (cached) {
        setWeather(cached);
        setLastWorkingPlace(place);
        setLoading(false);
        setIsCachedData(!fresh);
        setSavedTemps((prev) => ({
          ...prev,
          [place.id]: cached.current.temperature,
        }));
      } else {
        setWeather(null);
        setIsCachedData(false);
        setLoading(true);
      }

      const bypassForFresh = Boolean(options?.manualRefresh) || forceGpsWeatherRefreshRef.current;
      forceGpsWeatherRefreshRef.current = false;

      if (fresh && !bypassForFresh) {
        setApiError(null);
        setRefreshing(false);
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOffline(true);
        if (cached) setIsCachedData(true);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      setRefreshing(true);
      setApiError(null);

      try {
        const bundle = await fetchWeatherForPlace(
          place,
          options?.signal,
          bypassForFresh
        );
        writeCachedWeather(bundle);
        setWeather(bundle);
        setLastWorkingPlace(place);
        setIsCachedData(false);
        setIsOffline(false);
        setApiError(null);
        setSavedTemps((prev) => ({
          ...prev,
          [place.id]: bundle.current.temperature,
        }));
        if (options?.manualRefresh) {
          setJustRefreshedAt(bundle.fetchedAt);
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          logDiagnostic(
            'weather',
            'error',
            'Hava durumu verileri hiçbir kaynaktan alınamadı.',
            err instanceof Error ? err.message : undefined
          );
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setIsOffline(true);
          } else {
            setApiError(
              place.isGeolocated
                ? 'Konumunuz belirlendi ancak hava durumu verilerine şu anda ulaşılamıyor.'
                : 'Hava durumu servislerine şu an ulaşılamıyor.'
            );
          }
          if (cached) {
            setIsCachedData(true);
          } else {
            setWeather(null);
          }
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  // GPS-to-Weather Pipeline: immediate coordinate weather load + parallel reverse geocoding
  const applyValidatedGpsFix = useCallback(
    async (fix: ValidatedGpsFix, notifySuccess: boolean) => {
      gpsPipelineAbortRef.current?.abort();
      const controller = new AbortController();
      gpsPipelineAbortRef.current = controller;

      setGeoState('granted');
      setGeoBannerDismissed(false);
      setActiveGpsFix(fix);
      lastAcceptedGpsFixRef.current = fix;

      const immediatePlace = buildGpsSavedPlace(fix, null);
      forceGpsWeatherRefreshRef.current = true;
      setJustRefreshedAt(null);
      setActivePlace(immediatePlace);
      setLocationDispatchSeq((s) => s + 1);
      if (notifySuccess) {
        setGpsUpdatedNotice(true);
      }

      const resolved = await reverseGeocodeCoordinates(
        fix.latitude,
        fix.longitude,
        fix.isCoarsePrecision,
        controller.signal
      );
      if (controller.signal.aborted || !resolved) return;

      const namedPlace = buildGpsSavedPlace(fix, resolved);
      setActivePlace((prev) => {
        if (
          !prev ||
          !prev.isGeolocated ||
          Math.abs(prev.latitude - fix.latitude) > 0.0001 ||
          Math.abs(prev.longitude - fix.longitude) > 0.0001
        ) {
          return prev;
        }
        return namedPlace;
      });
      setWeather((prev) => {
        if (
          !prev ||
          !prev.place.isGeolocated ||
          Math.abs(prev.requestedLatitude - fix.latitude) > 0.0001 ||
          Math.abs(prev.requestedLongitude - fix.longitude) > 0.0001
        ) {
          return prev;
        }
        const updated: WeatherBundle = {
          ...prev,
          place: {
            ...namedPlace,
            elevation: prev.elevation ?? namedPlace.elevation,
            timezone: prev.timezone || namedPlace.timezone,
          },
        };
        writeCachedWeather(updated);
        return updated;
      });
    },
    []
  );

  const triggerLocationDetection = useCallback(
    async (manual = false) => {
      if (manual) {
        setGeoBannerDismissed(false);
        setGpsUpdatedNotice(false);
        setIpLocationError(null);
      }
      setLocating(true);
      setGpsStage('high_accuracy');

      const outcome = await requestRealGpsPosition({
        onStageChange: (stage) => setGpsStage(stage),
      });
      setLocating(false);
      setGpsStage(null);

      if (outcome.status === 'granted') {
        setWatchingGps(true);
        setPermissionGuideOpen(false);
        await applyValidatedGpsFix(outcome.fix, manual);
      } else {
        setGeoState(outcome.status);
        if (manual) {
          setGeoBannerDismissed(false);
          if (outcome.status === 'denied' || outcome.status === 'embedded_blocked') {
            setPermissionGuideOpen(true);
          }
        }
      }
    },
    [applyValidatedGpsFix]
  );

  const handleUseApproximateIpLocation = useCallback(async () => {
    setLocatingIp(true);
    setIpLocationError(null);
    const approx = await fetchApproximateIpLocation();
    setLocatingIp(false);

    if (!approx) {
      setIpLocationError(
        'Yaklaşık ağ konumu şu anda alınamadı. İnternet bağlantınızı kontrol edebilir veya şehir arayabilirsiniz.'
      );
      return;
    }

    const ipPlace = buildIpSavedPlace(approx);
    setWatchingGps(false);
    setPermissionGuideOpen(false);
    setGeoBannerDismissed(true);
    setJustRefreshedAt(null);
    forceGpsWeatherRefreshRef.current = true;
    setActivePlace(ipPlace);
    setLocationDispatchSeq((s) => s + 1);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((t) => t + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    inspectGeolocationState().then((detectedState) => {
      if (!active) return;
      setGeoState(detectedState);
      if (detectedState === 'granted') {
        void triggerLocationDetection(false);
      }
    });

    const unsubscribe = subscribeGeolocationPermissionChanges((nextState) => {
      if (!active) return;
      const prevState = geoStateRef.current;
      setGeoState(nextState);
      if (nextState === 'granted' && prevState !== 'granted') {
        setPermissionGuideOpen(false);
        setGeoBannerDismissed(false);
        void triggerLocationDetection(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [triggerLocationDetection]);

  useEffect(() => {
    if (!watchingGps || geoState !== 'granted') return;

    const stopWatch = startGpsWatch(
      (nextFix) => {
        const check = shouldAcceptWatchUpdate(lastAcceptedGpsFixRef.current, nextFix);
        if (check.accept) {
          logDiagnostic(
            'watch',
            'info',
            `Anlamlı konum değişikliği algılandı (${Math.round(check.distanceMeters)} m); hava güncelleniyor.`
          );
          void applyValidatedGpsFix(nextFix, true);
        } else {
          setActiveGpsFix((prev) =>
            prev
              ? {
                  ...prev,
                  accuracyMeters: nextFix.accuracyMeters,
                  timestampMs: nextFix.timestampMs,
                  isCoarsePrecision: nextFix.isCoarsePrecision,
                }
              : prev
          );
        }
      },
      (errStatus) => {
        setWatchingGps(false);
        setGeoState(errStatus);
        setGeoBannerDismissed(false);
      }
    );

    return () => {
      stopWatch();
    };
  }, [watchingGps, geoState, applyValidatedGpsFix]);

  useEffect(() => {
    if (!gpsUpdatedNotice) return;
    const t = window.setTimeout(() => setGpsUpdatedNotice(false), 6000);
    return () => window.clearTimeout(t);
  }, [gpsUpdatedNotice]);

  const activePlaceFetchKey = activePlace
    ? `${activePlace.id}:${activePlace.latitude.toFixed(5)}:${activePlace.longitude.toFixed(5)}:${locationDispatchSeq}`
    : null;

  useEffect(() => {
    const place = activePlaceRef.current;
    if (!activePlaceFetchKey || !place) return;
    const controller = new AbortController();
    void loadPlaceWeather(place, { signal: controller.signal });
    return () => controller.abort();
  }, [activePlaceFetchKey, loadPlaceWeather]);

  // Background weather refresh every 12 minutes & when returning to foreground
  useEffect(() => {
    const checkAndRefreshIfStale = () => {
      if (document.hidden || !activePlace) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (weather && !isCacheFresh(weather)) {
        setIsCachedData(true);
        void loadPlaceWeather(activePlace, { manualRefresh: false });
      }
    };

    const intervalId = window.setInterval(checkAndRefreshIfStale, 60000);
    const onVisibilityChange = () => {
      if (!document.hidden) {
        checkAndRefreshIfStale();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activePlace, weather, loadPlaceWeather]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      if (activePlace) {
        void loadPlaceWeather(activePlace, { manualRefresh: true });
      }
    };
    const handleOffline = () => {
      setIsOffline(true);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [activePlace, loadPlaceWeather]);

  // Single batched multi-location call for saved cities bar
  useEffect(() => {
    if (isOffline || savedPlaces.length === 0) return;
    const controller = new AbortController();
    fetchSavedPlacesSnapshots(savedPlaces, controller.signal).then((temps) => {
      if (!controller.signal.aborted && Object.keys(temps).length > 0) {
        setSavedTemps((prev) => ({ ...prev, ...temps }));
      }
    });
    return () => controller.abort();
  }, [savedPlaces, isOffline]);

  const handleManualRefresh = useCallback(() => {
    if (!activePlace) return;
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;
    void loadPlaceWeather(activePlace, { manualRefresh: true, signal: controller.signal });
  }, [activePlace, loadPlaceWeather]);

  // Automatic cross-model verification against ECMWF IFS & DWD ICON when weather loads
  useEffect(() => {
    if (!weather) {
      setSecondaryModels([]);
      setVerifyingModels(false);
      return;
    }

    verificationAbortRef.current?.abort();
    const controller = new AbortController();
    verificationAbortRef.current = controller;
    setVerifyingModels(true);

    fetchCrossModelObservations(weather.place.latitude, weather.place.longitude, {
      signal: controller.signal,
    })
      .then((models) => {
        if (!controller.signal.aborted) {
          setSecondaryModels(models);
        }
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setSecondaryModels([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setVerifyingModels(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [weather?.place.latitude, weather?.place.longitude, weather?.fetchedAt]);

  // Non-blocking background Air Quality (EAQI / PM2.5 / PM10) fetch after primary forecast renders
  useEffect(() => {
    if (!weather || weather.airQuality !== null || isOffline) return;

    const controller = new AbortController();
    const targetPlaceId = weather.place.id;
    const targetFetchedAt = weather.fetchedAt;

    fetchAirQualitySummary(weather.place.latitude, weather.place.longitude, controller.signal)
      .then((aqi) => {
        if (controller.signal.aborted || !aqi) return;
        patchCachedWeatherAirQuality(targetPlaceId, targetFetchedAt, aqi);
        setWeather((prev) => {
          if (!prev || prev.place.id !== targetPlaceId || prev.fetchedAt !== targetFetchedAt) {
            return prev;
          }
          return {
            ...prev,
            airQuality: aqi,
          };
        });
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          // AQI remains null gracefully when secondary endpoint is unavailable
        }
      });

    return () => controller.abort();
  }, [
    weather?.place.id,
    weather?.place.latitude,
    weather?.place.longitude,
    weather?.fetchedAt,
    weather?.airQuality,
    isOffline,
  ]);

  const handleReverify = useCallback(async () => {
    if (!activePlace) return;
    refreshAbortRef.current?.abort();
    verificationAbortRef.current?.abort();

    const controller = new AbortController();
    refreshAbortRef.current = controller;
    verificationAbortRef.current = controller;
    setVerifyingModels(true);

    try {
      await loadPlaceWeather(activePlace, { manualRefresh: true, signal: controller.signal });
      const models = await fetchCrossModelObservations(
        activePlace.latitude,
        activePlace.longitude,
        { signal: controller.signal, forceRefresh: true }
      );
      if (!controller.signal.aborted) {
        setSecondaryModels(models);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        logDiagnostic('weather', 'warn', 'Yeniden doğrulama tamamlanamadı.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setVerifyingModels(false);
      }
    }
  }, [activePlace, loadPlaceWeather]);

  const handleSelectPlace = useCallback(
    (place: SavedPlace) => {
      setJustRefreshedAt(null);
      setGpsUpdatedNotice(false);
      if (!place.isGeolocated) {
        setWatchingGps(false);
      }
      setActivePlace(place);
      if (savedPlaces.some((p) => p.id === place.id)) {
        persistActivePlaceId(place.id);
      }
    },
    [savedPlaces]
  );

  const canReturnToPrevious = Boolean(
    lastWorkingPlace && activePlace && lastWorkingPlace.id !== activePlace.id
  );
  const handleReturnToPrevious = useCallback(() => {
    if (lastWorkingPlace && activePlace && lastWorkingPlace.id !== activePlace.id) {
      handleSelectPlace(lastWorkingPlace);
    }
  }, [lastWorkingPlace, activePlace, handleSelectPlace]);

  const handleToggleSavePlace = useCallback(
    (place: SavedPlace) => {
      const exists = savedPlaces.some(
        (p) =>
          p.id === place.id ||
          (Math.abs(p.latitude - place.latitude) < 0.05 &&
            Math.abs(p.longitude - place.longitude) < 0.05)
      );
      let next: SavedPlace[];
      if (exists) {
        next = savedPlaces.filter(
          (p) =>
            p.id !== place.id &&
            !(
              Math.abs(p.latitude - place.latitude) < 0.05 &&
              Math.abs(p.longitude - place.longitude) < 0.05
            )
        );
        if (activePlace && activePlace.id === place.id && !activePlace.isGeolocated) {
          setActivePlace(next[0] ?? null);
        }
      } else {
        next = [place, ...savedPlaces].slice(0, 6);
      }
      setSavedPlaces(next);
      persistSavedPlaces(next);
    },
    [savedPlaces, activePlace]
  );

  const handleToggleUnit = useCallback(() => {
    setUnit((prev) => {
      const next: TemperatureUnit = prev === 'C' ? 'F' : 'C';
      persistUnitPreference(next);
      return next;
    });
  }, []);

  const handleLocateMe = useCallback(() => {
    void triggerLocationDetection(true);
  }, [triggerLocationDetection]);

  const handleOpenSearch = useCallback(() => {
    setSearchOpen(true);
  }, []);

  const handleOpenInspector = useCallback(() => {
    setVerificationInspectorOpen(true);
  }, []);

  const handleReverifyAction = useCallback(() => {
    void handleReverify();
  }, [handleReverify]);

  const isCurrentSaved = activePlace
    ? savedPlaces.some(
        (p) =>
          p.id === activePlace.id ||
          (Math.abs(p.latitude - activePlace.latitude) < 0.05 &&
            Math.abs(p.longitude - activePlace.longitude) < 0.05)
      )
    : false;

  const theme = useMemo(() => {
    if (!weather) {
      return getAtmosphereTheme(1, true);
    }
    return getAtmosphereTheme(weather.current.weatherCode, weather.current.isDay);
  }, [weather]);

  const todayForecast = weather?.daily[0];
  const currentSky = useMemo(() => (weather ? describeSky(weather) : null), [weather]);
  const insights = useMemo(() => {
    if (!weather) return null;
    return analyzeWeather(weather, unit);
  }, [weather, unit]);

  const scene = insights?.scene ?? FALLBACK_SCENE;
  const sceneCondition = useMemo(() => mapSceneToCondition(scene), [scene]);
  const heroConditionLabel = insights?.conditionTitle ?? currentSky?.label ?? theme.conditionTitle;

  const scenesByHour = useMemo(
    () =>
      FLAGS.scrubV2 && weather
        ? buildHourlyScenes(
            weather.hourly,
            weather.place.latitude,
            weather.place.longitude,
            weather.utcOffsetSeconds
          )
        : [],
    [weather]
  );

  const effectiveScene =
    import.meta.env.DEV && soakSceneOverride ? soakSceneOverride : scene;
  const effectiveCondition = useMemo(
    () => mapSceneToCondition(effectiveScene),
    [effectiveScene]
  );

  // Idle prefetch lazy drawers/modals/overlays after first meaningful paint
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const prefetchLazyViews = () => {
      void loadCitySearchOverlay();
      void loadVerificationInspectorModal();
      void loadLocationPermissionSheet();
    };
    const win = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(prefetchLazyViews, { timeout: 4500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(prefetchLazyViews, 2200);
    return () => window.clearTimeout(timer);
  }, []);

  // Screen-reader live announcement throttled strictly to once per completed weather refresh
  useEffect(() => {
    if (!weather) return;
    if (lastAnnouncedFetchedAtRef.current === weather.fetchedAt) return;
    lastAnnouncedFetchedAtRef.current = weather.fetchedAt;
    const tempDisplay = convertTemp(weather.current.temperature, unitRef.current);
    const skyLabel = describeSky(weather).label.toLocaleLowerCase('tr-TR');
    setLiveAnnouncement(`Hava durumu güncellendi: ${tempDisplay}°, ${skyLabel}`);
  }, [weather]);

  const scrubContextKey = weather
    ? `${weather.place.id}:${weather.fetchedAt}`
    : activePlace
      ? `${activePlace.id}:none`
      : null;

  useEffect(() => {
    if (!FLAGS.scrubV2) return;
    scrubStore.syncContext(scrubContextKey);
  }, [scrubContextKey]);

  const [paperTheme, setPaperTheme] = useState<PaperThemeId>(() => loadPaperTheme());
  const surfaceTone = useMemo(
    () => resolveEffectiveSurfaceTone(paperTheme, scene.paperTone),
    [paperTheme, scene.paperTone]
  );
  const skyThemeControllerRef = useRef<ReturnType<typeof createThemeController> | null>(null);
  if (!skyThemeControllerRef.current) {
    skyThemeControllerRef.current = createThemeController();
  }
  const hasInlineSkyVarsRef = useRef<boolean>(false);
  const lastThemeContextKeyRef = useRef<string | null>(null);

  const handleChangePaperTheme = useCallback((nextTheme: PaperThemeId) => {
    setPaperTheme(nextTheme);
    persistPaperTheme(nextTheme);
  }, []);

  const [debugIcons, setDebugIcons] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('debug') === 'icons'
  );
  const [debugSky, setDebugSky] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('debug') === 'sky'
  );
  const [debugAmbient, setDebugAmbient] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('debug') === 'ambient'
  );

  useEffect(() => {
    const onPopState = () => {
      const mode =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('debug')
          : null;
      setDebugIcons(mode === 'icons');
      setDebugSky(mode === 'sky');
      setDebugAmbient(mode === 'ambient');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const closeDebugView = useCallback(() => {
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('debug');
      url.searchParams.delete('c');
      url.searchParams.delete('night');
      url.searchParams.delete('level');
      window.history.pushState({}, '', url.toString());
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setDebugIcons(false);
    setDebugSky(false);
    setDebugAmbient(false);
  }, []);

  // Apply atmospheric paper theme, contrast tone, SkyTheme OKLab vars (behind FLAGS.themeV2), and PWA theme-color in one batched effect
  useEffect(() => {
    if (debugIcons || debugSky || debugAmbient) return;
    const root = document.documentElement;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    const controller = skyThemeControllerRef.current!;

    if (!FLAGS.themeV2 || paperTheme !== 'auto') {
      controller.reset();
      const hadInlineVars = hasInlineSkyVarsRef.current;
      if (!hadInlineVars) {
        root.dataset.paperTheme = paperTheme;
        root.dataset.paperTone = surfaceTone;
        if (metaTheme) {
          metaTheme.setAttribute('content', resolveThemeMetaColor(paperTheme, surfaceTone));
        }
        return;
      }

      const rafId = window.requestAnimationFrame(() => {
        root.dataset.paperTheme = paperTheme;
        root.dataset.paperTone = surfaceTone;
        clearSkyThemeVars(root);
        hasInlineSkyVarsRef.current = false;
        if (metaTheme) {
          metaTheme.setAttribute('content', resolveThemeMetaColor(paperTheme, surfaceTone));
        }
      });
      return () => window.cancelAnimationFrame(rafId);
    }

    if (FLAGS.scrubV2 && scrubStore.getSnapshot().mode !== 'idle') {
      return;
    }

    const themeContextKey = `${activePlace?.id ?? 'none'}:${weather?.fetchedAt ?? 0}`;
    if (lastThemeContextKeyRef.current !== themeContextKey) {
      lastThemeContextKeyRef.current = themeContextKey;
      controller.reset();
    }

    const nextTheme = controller.update(scene, sceneCondition);
    if (!nextTheme) {
      root.dataset.paperTheme = paperTheme;
      root.dataset.paperTone = surfaceTone;
      return;
    }

    const rafId = window.requestAnimationFrame(() => {
      root.dataset.paperTheme = paperTheme;
      root.dataset.paperTone = surfaceTone;
      for (const [prop, value] of Object.entries(nextTheme.vars)) {
        root.style.setProperty(prop, value);
      }
      hasInlineSkyVarsRef.current = true;
      if (metaTheme) {
        metaTheme.setAttribute('content', nextTheme.vars['--paper-ivory']);
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    paperTheme,
    surfaceTone,
    scene.sunElevation,
    sceneCondition,
    activePlace?.id,
    weather?.fetchedAt,
    debugIcons,
    debugSky,
    debugAmbient,
  ]);

  // Mobile scroll-spy across primary weather sections
  useEffect(() => {
    if (!weather || debugIcons || debugSky || debugAmbient || typeof IntersectionObserver === 'undefined') return;
    const sectionIds: MobileSectionId[] = ['now', 'hourly', 'daily', 'details'];
    const elements = sectionIds
      .map((id) => document.getElementById(`section-${id}`))
      .filter((el): el is HTMLElement => Boolean(el));

    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const id = visible[0].target.id.replace('section-', '') as MobileSectionId;
          setActiveMobileSection(id);
        }
      },
      {
        rootMargin: '-18% 0px -55% 0px',
        threshold: [0.05, 0.25],
      }
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [weather, debugIcons, debugSky, debugAmbient]);

  const handleSelectMobileSection = useCallback((sectionId: MobileSectionId) => {
    setActiveMobileSection(sectionId);
    if (sectionId === 'now') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const el = document.getElementById(`section-${sectionId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const localDate = useMemo(() => {
    void clockTick;
    return weather ? formatLocalDate(weather.timezone, weather.utcOffsetSeconds) : '';
  }, [weather, clockTick]);
  const localClock = useMemo(() => {
    void clockTick;
    return weather ? formatLocalClock(weather.timezone, weather.utcOffsetSeconds) : '';
  }, [weather, clockTick]);

  const locationDisplayName = activePlace?.name ?? '';
  const activeGpsAccuracy = activePlace?.isGeolocated
    ? activeGpsFix?.accuracyMeters ?? activePlace.gpsAccuracyMeters ?? null
    : null;
  const activeGpsTimestamp = activePlace?.isGeolocated
    ? activeGpsFix?.timestampMs ?? activePlace.gpsTimestampMs ?? null
    : null;
  const isStaleData = Boolean(
    weather && (isCachedData || Date.now() - weather.fetchedAt >= CACHE_FRESH_MS)
  );
  const isVeryStaleData = useMemo(() => {
    void clockTick;
    return Boolean(weather && isWeatherDataOlderThanStaleLimit(weather.fetchedAt));
  }, [weather, clockTick]);

  useEffect(() => {
    if (FLAGS.scrubV2 && isVeryStaleData) {
      scrubStore.clear();
    }
  }, [isVeryStaleData]);

  const activeElevation = weather?.elevation ?? activePlace?.elevation ?? null;
  const locationMetaLine = useMemo(() => {
    if (!activePlace) return [];
    const parts: string[] = [];
    if (activePlace.isGeolocated) {
      parts.push(formatCoordinates(activePlace.latitude, activePlace.longitude, 2));
      if (activePlace.country) parts.push(activePlace.country);
      if (activeGpsAccuracy !== null) {
        parts.push(
          `GPS ±${activeGpsAccuracy} m${activeGpsAccuracy > 1000 ? ' (yaklaşık)' : ''}`
        );
      }
    } else if (activePlace.locationSource === 'ip') {
      parts.push('Ağ Konumu (Yaklaşık)');
      const regionParts = [activePlace.admin1, activePlace.country].filter(Boolean).join(', ');
      if (regionParts) parts.push(regionParts);
    } else {
      const regionParts = [activePlace.admin2, activePlace.admin1, activePlace.country]
        .filter(Boolean)
        .join(', ');
      if (regionParts) parts.push(regionParts);
    }
    if (activeElevation !== null) {
      parts.push(`rakım ${Math.round(activeElevation)} m`);
    }
    if (localDate) parts.push(localDate);
    if (localClock) parts.push(localClock);
    return parts;
  }, [activePlace, activeElevation, activeGpsAccuracy, localDate, localClock]);

  const mobileMetaParts = useMemo(() => {
    if (!activePlace) return [];
    const parts: string[] = [];
    if (activePlace.isGeolocated) {
      parts.push(formatCoordinates(activePlace.latitude, activePlace.longitude, 2));
      if (activePlace.country && activePlace.country !== 'GPS Koordinatları') {
        parts.push(activePlace.country);
      }
      if (activeGpsAccuracy !== null) {
        parts.push(`±${activeGpsAccuracy} m`);
      }
    } else if (activePlace.locationSource === 'ip') {
      parts.push('Ağ Konumu (Yaklaşık)');
      const shortRegion = activePlace.country || activePlace.admin1;
      if (shortRegion) parts.push(shortRegion);
    } else {
      const shortRegion = activePlace.country || activePlace.admin1;
      if (shortRegion) parts.push(shortRegion);
    }
    if (localDate) parts.push(localDate);
    if (localClock) parts.push(localClock);
    return parts;
  }, [activePlace, activeGpsAccuracy, localDate, localClock]);

  const statusLine = useMemo(() => {
    if (refreshing) return 'Hava verileri yenileniyor…';
    if (isStaleData && weather?.fetchedAt) {
      return `Son alınan veri: ${formatUpdatedTime(weather.fetchedAt)} (güncel değil)`;
    }
    if (justRefreshedAt) {
      return `${formatUpdatedTime(justRefreshedAt)} itibarıyla güncellendi (güncel)`;
    }
    if (weather?.fetchedAt) {
      return `Son güncelleme ${formatUpdatedTime(weather.fetchedAt)} (güncel)`;
    }
    return '';
  }, [refreshing, isStaleData, justRefreshedAt, weather?.fetchedAt]);

  const verificationReport = useMemo(() => {
    void clockTick;
    if (!weather) return null;
    return auditWeatherBundle(weather, secondaryModels, {
      geoState,
      isGeolocated: Boolean(activePlace?.isGeolocated),
      locationSource: activePlace?.locationSource,
      accuracyMeters: activeGpsAccuracy,
      gpsTimestampMs: activeGpsTimestamp,
      isSecureContext: isSecureLocationContext(),
      isEmbedded: isEmbeddedIframe(),
      watchingGps,
      isOffline,
      isCrossChecking: verifyingModels,
    });
  }, [
    clockTick,
    weather,
    secondaryModels,
    geoState,
    activePlace?.isGeolocated,
    activePlace?.locationSource,
    activeGpsAccuracy,
    activeGpsTimestamp,
    watchingGps,
    isOffline,
    verifyingModels,
  ]);

  if (debugIcons) {
    return (
      <Suspense fallback={null}>
        <LazyIconDebugGrid onExit={closeDebugView} />
      </Suspense>
    );
  }

  if (debugSky) {
    return (
      <Suspense fallback={null}>
        <LazySkyThemeDebugGrid onExit={closeDebugView} />
      </Suspense>
    );
  }

  if (debugAmbient) {
    return (
      <Suspense fallback={null}>
        <LazyAmbientDebugView onExit={closeDebugView} />
      </Suspense>
    );
  }

  return (
    <div
      id="top"
      className="relative min-h-screen bg-[var(--paper-ivory)] text-[var(--ink-umber)] sky-surface-transition"
    >
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <PaperTextureLayer
        paperTone={surfaceTone}
        paperTheme={paperTheme}
        condition={sceneCondition}
      />

      <AlmanacHeader
        savedPlaces={savedPlaces}
        activePlaceId={activePlace?.id ?? null}
        savedTemps={savedTemps}
        unit={unit}
        locating={locating}
        paperTheme={paperTheme}
        locationTone={effectiveScene.paperTone}
        onSelectPlace={handleSelectPlace}
        onRemovePlace={handleToggleSavePlace}
        onLocateMe={handleLocateMe}
        onOpenSearch={handleOpenSearch}
        onToggleUnit={handleToggleUnit}
        onChangePaperTheme={handleChangePaperTheme}
        onPaletteOpenChange={setPaletteOpen}
      />

      <FunctionalStateBanner
        geoState={geoState}
        geoBannerDismissed={geoBannerDismissed}
        locating={locating}
        gpsStage={gpsStage}
        locatingIp={locatingIp}
        ipLocationError={ipLocationError}
        gpsUpdatedNotice={gpsUpdatedNotice}
        isActivePlaceGeolocated={Boolean(activePlace?.isGeolocated)}
        isOffline={isOffline}
        apiError={apiError}
        hasCachedData={Boolean(weather)}
        isStaleData={isStaleData}
        cachedAtMs={weather?.fetchedAt}
        previousPlaceName={canReturnToPrevious ? lastWorkingPlace?.name : null}
        onReturnToPrevious={canReturnToPrevious ? handleReturnToPrevious : undefined}
        onRequestLocation={() => void triggerLocationDetection(true)}
        onOpenPermissionGuide={() => setPermissionGuideOpen(true)}
        onUseApproximateIp={() => void handleUseApproximateIpLocation()}
        onOpenSearch={() => setSearchOpen(true)}
        onRetryFetch={handleManualRefresh}
        onDismissGeoBanner={() => setGeoBannerDismissed(true)}
        onDismissGpsUpdatedNotice={() => setGpsUpdatedNotice(false)}
      />

      <main className="relative z-10 pb-8">
        <WatercolorSkyStage
          scene={effectiveScene}
          hourly={weather?.hourly}
          paperTone={surfaceTone}
          scenesByHour={FLAGS.scrubV2 ? scenesByHour : undefined}
        />

        <div className="mx-auto max-w-5xl px-4 sm:px-8 -mt-3 md:-mt-8 relative z-20">
          {/* Empty Initial Welcome State (before user picks a city or grants GPS) */}
          {!activePlace && (
            <section className="py-10 sm:py-16 text-center max-w-xl mx-auto">
              <WatercolorHeroIllustration
                scene={scene}
                conditionLabel="Açık"
                width={148}
                height={114}
                className="mx-auto mb-3"
              />
              <h1 className="font-editorial text-3xl sm:text-4xl font-medium text-[var(--ink-umber)] text-balance">
                Gökyüzü Defteriniz Hazır
              </h1>
              <p className="mt-3 text-sm sm:text-base text-[var(--ink-walnut)] leading-relaxed">
                Başlamak için tek dokunuşla GPS izni verin, yaklaşık ağ konumuyla devam edin ya da ilk şehrinizi ekleyin.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void triggerLocationDetection(true)}
                  disabled={locating}
                  className="btn-almanac-primary"
                >
                  <LocatePenIcon className="h-4 w-4 text-[var(--ink-sky)]" />
                  <span>
                    {locating
                      ? gpsStage === 'coarse_fallback'
                        ? 'Ağ destekli GPS deneniyor…'
                        : 'Konum belirleniyor…'
                      : 'Konumumu Algıla ve İzin Ver'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleUseApproximateIpLocation()}
                  disabled={locatingIp || locating}
                  className="btn-almanac-secondary"
                >
                  <PinPenIcon className="h-4 w-4 text-[var(--ink-accent)]" />
                  <span>{locatingIp ? 'Ağ konumu alınıyor…' : 'Yaklaşık Ağ Konumu'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  className="btn-almanac-ghost text-[var(--ink-accent)]"
                >
                  <SearchPenIcon className="h-4 w-4" />
                  <span>+ Şehir ekle</span>
                </button>
              </div>
            </section>
          )}

          {/* 1. CURRENT WEATHER */}
          {activePlace && (
            <section
              id="section-now"
              aria-label="Anlık hava durumu"
              className="pb-6 md:pb-9 scroll-mt-16 md:scroll-mt-6"
            >
              {/* Dedicated Mobile First-Class Hero: compact header -> centered large watercolor -> hero temperature -> quiet saved cities strip */}
              <div className="md:hidden">
                <div className="flex flex-col items-center text-center">
                  {mobileMetaParts.length > 0 && (
                    <p className="flex flex-wrap items-center justify-center gap-x-2 text-xs text-[var(--ink-walnut)]">
                      {mobileMetaParts.map((part, idx) => (
                        <span key={`${part}-${idx}`} className="inline-flex items-center gap-2">
                          {idx > 0 && (
                            <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
                          )}
                          <span className={part === localClock ? 'tabular-nums' : undefined}>
                            {part}
                          </span>
                        </span>
                      ))}
                    </p>
                  )}

                  <div className="mt-0.5 flex items-center justify-center gap-1.5">
                    <h1 className="font-editorial text-[2rem] leading-tight font-medium tracking-tight text-[var(--ink-umber)] text-balance">
                      {locationDisplayName}
                    </h1>
                    {!activePlace.isGeolocated && (
                      <button
                        type="button"
                        onClick={() => handleToggleSavePlace(activePlace)}
                        aria-label={
                          isCurrentSaved
                            ? `${activePlace.name} kayıtlı yerlerden çıkar`
                            : `${activePlace.name} konumunu kaydet`
                        }
                        title={isCurrentSaved ? 'Kayıtlı şehirlerden çıkar' : 'Şehri kaydet'}
                        className="btn-almanac-icon text-[var(--ink-accent)]"
                      >
                        <BookmarkPenIcon filled={isCurrentSaved} className="h-5 w-5" />
                      </button>
                    )}
                  </div>

                  {weather && (
                    <HeroConditionSubtitle
                      weather={weather}
                      liveLabel={heroConditionLabel}
                      isOffline={isOffline}
                      isStaleData={isStaleData}
                    />
                  )}

                  {activePlace.isGeolocated && (
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[var(--ink-pencil)]">
                      <span className="tabular-nums">
                        {formatCoordinates(activePlace.latitude, activePlace.longitude, 2)}
                        {activeGpsAccuracy !== null && activeGpsAccuracy > 1000
                          ? ' · Yaklaşık GPS doğruluğu'
                          : ''}
                      </span>
                      {geoState === 'granted' && (
                        <button
                          type="button"
                          onClick={() => setWatchingGps((w) => !w)}
                          className="btn-almanac-ghost px-2 text-xs underline decoration-[var(--ink-sky)]/55 underline-offset-4"
                        >
                          {watchingGps ? 'Takibi durdur' : 'Konum takibini başlat'}
                        </button>
                      )}
                    </div>
                  )}

                  {!activePlace.isGeolocated && activePlace.locationSource === 'ip' && (
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[var(--ink-pencil)]">
                      <span>Yaklaşık ağ konumu</span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => void triggerLocationDetection(true)}
                        className="btn-almanac-ghost px-2 text-xs underline decoration-[var(--ink-sky)]/55 underline-offset-4"
                      >
                        Gerçek GPS&apos;i Başlat
                      </button>
                    </div>
                  )}
                </div>

                {weather ? (
                  <div className="mt-2 flex flex-col items-center text-center">
                    <HeroReadout
                      variant="mobile"
                      weather={weather}
                      todayForecast={todayForecast}
                      liveLabel={heroConditionLabel}
                      unit={unit}
                      illustration={
                        <WatercolorHeroIllustration
                          scene={effectiveScene}
                          conditionLabel={heroConditionLabel}
                          width={116}
                          height={90}
                          className="shrink-0"
                          scenesByHour={FLAGS.scrubV2 ? scenesByHour : undefined}
                        />
                      }
                    />

                    {!isVeryStaleData && insights && (
                      <p
                        aria-live="polite"
                        className="mt-3 font-editorial italic text-[17px] leading-snug text-[var(--ink-umber)] max-w-[36ch]"
                      >
                        {insights.adviceSentence}
                      </p>
                    )}
                  </div>
                ) : loading ? (
                  <div aria-busy="true" className="mt-3 flex flex-col items-center gap-4 py-4">
                    <div className="h-[168px] w-[240px] rounded-full wash-skeleton" />
                    <div className="h-14 w-28 rounded-2xl wash-skeleton" />
                    <div className="h-4 w-56 rounded-full wash-skeleton" />
                    <p className="text-sm font-editorial italic text-[var(--ink-pencil)]">
                      {locationDisplayName} için suluboya gökyüzü hazırlanıyor…
                    </p>
                  </div>
                ) : null}
              </div>

              {/* Desktop Editorial Two-Column Hero */}
              <div className="hidden md:flex flex-row items-end justify-between gap-6">
                <div className="max-w-xl">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-[var(--ink-walnut)]">
                    {locationMetaLine.map((part, idx) => (
                      <span key={`${part}-${idx}`} className="inline-flex items-center gap-2">
                        {idx > 0 && (
                          <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
                        )}
                        <span className={part === localClock ? 'tabular-nums' : undefined}>{part}</span>
                      </span>
                    ))}
                    {weather && (isOffline || isStaleData) && (
                      <>
                        <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
                        <span className="font-medium text-[var(--ink-accent)]">
                          güncel değil
                        </span>
                      </>
                    )}
                  </div>

                  <div className="mt-1.5 flex items-center gap-2.5">
                    <h1 className="font-editorial text-5xl lg:text-[3.25rem] font-medium tracking-tight text-[var(--ink-umber)] text-balance">
                      {locationDisplayName}
                    </h1>
                    {!activePlace.isGeolocated && (
                      <button
                        type="button"
                        onClick={() => handleToggleSavePlace(activePlace)}
                        aria-label={
                          isCurrentSaved
                            ? `${activePlace.name} kayıtlı yerlerden çıkar`
                            : `${activePlace.name} konumunu kaydet`
                        }
                        title={isCurrentSaved ? 'Kayıtlı şehirlerden çıkar' : 'Şehri kaydet'}
                        className="btn-almanac-icon text-[var(--ink-accent)]"
                      >
                        <BookmarkPenIcon filled={isCurrentSaved} className="h-5 w-5" />
                      </button>
                    )}
                  </div>

                  {activePlace.isGeolocated && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ink-pencil)]">
                      <span>
                        {activeGpsAccuracy !== null && activeGpsAccuracy > 1000
                          ? 'GPS doğruluğu düşük olduğundan yaklaşık bölge esas alındı; tahmin ham GPS koordinatınızdan alınır.'
                          : 'Tahmin doğrudan cihazınızın gerçek GPS koordinatları üzerinden Open-Meteo verilerinden alınır.'}
                      </span>
                      {geoState === 'granted' && (
                        <button
                          type="button"
                          onClick={() => setWatchingGps((w) => !w)}
                          className="btn-almanac-ghost px-1.5 text-xs underline decoration-[var(--ink-sky)]/55 underline-offset-4"
                        >
                          {watchingGps ? 'Konum takibini durdur' : 'Konum takibini başlat'}
                        </button>
                      )}
                    </div>
                  )}

                  {!activePlace.isGeolocated && activePlace.locationSource === 'ip' && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ink-pencil)]">
                      <span>
                        Yaklaşık ağ (IP) konumu üzerinden Open-Meteo verisi · Gerçek GPS izni açıldığında otomatik güncellenir.
                      </span>
                      <button
                        type="button"
                        onClick={() => void triggerLocationDetection(true)}
                        className="btn-almanac-ghost px-1.5 text-xs underline decoration-[var(--ink-sky)]/55 underline-offset-4"
                      >
                        Gerçek GPS&apos;i Başlat
                      </button>
                    </div>
                  )}

                  {!isVeryStaleData && insights && (
                    <p
                      aria-live="polite"
                      className="mt-3 font-editorial italic text-xl leading-relaxed text-[var(--ink-umber)] max-w-prose"
                    >
                      {insights.adviceSentence}
                    </p>
                  )}
                </div>

                {weather ? (
                  <div className="flex flex-row items-center gap-5 justify-end">
                    <WatercolorHeroIllustration
                      scene={effectiveScene}
                      conditionLabel={heroConditionLabel}
                      width={148}
                      height={114}
                      scenesByHour={FLAGS.scrubV2 ? scenesByHour : undefined}
                    />
                    <HeroReadout
                      variant="desktop"
                      weather={weather}
                      todayForecast={todayForecast}
                      liveLabel={heroConditionLabel}
                      unit={unit}
                    />
                  </div>
                ) : loading ? (
                  <div aria-busy="true" className="flex items-center gap-5 py-4">
                    <div className="h-[164px] w-[228px] rounded-full wash-skeleton" />
                    <div className="space-y-3">
                      <div className="h-20 w-36 rounded-2xl wash-skeleton" />
                      <div className="h-4 w-48 rounded-full wash-skeleton" />
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Quiet mobile thumb-scroll strip tucked right below the hero (inline add/remove) */}
              <nav
                aria-label="Kayıtlı yerler"
                className="mt-4 flex md:hidden items-center gap-3 overflow-x-auto no-scrollbar snap-x snap-mandatory touch-pan-x pb-1"
              >
                {savedPlaces.map((place) => {
                  const isActive = place.id === activePlace.id;
                  const rawTemp = savedTemps[place.id];
                  return (
                    <div key={place.id} className="inline-flex items-center snap-start shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSelectPlace(place)}
                        data-active={isActive}
                        className={`pigment-underline min-h-[44px] px-1.5 text-sm whitespace-nowrap shrink-0 cursor-pointer ${
                          isActive ? 'font-medium text-[var(--ink-umber)]' : 'text-[var(--ink-walnut)]'
                        }`}
                      >
                        {place.name}
                        {typeof rawTemp === 'number' && (
                          <span className="ml-1.5 tabular-nums text-[var(--ink-pencil)]">
                            {convertTemp(rawTemp, unit)}°
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleSavePlace(place)}
                        aria-label={`${place.name} şehrini kaldır`}
                        className="btn-almanac-icon -ml-1.5 text-[var(--ink-pencil)] hover:text-[var(--ink-accent)]"
                      >
                        <ClosePenIcon className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  className="snap-start btn-almanac-ghost px-2 text-xs underline decoration-[var(--rule-pencil)] underline-offset-4"
                >
                  + Şehir ekle
                </button>
              </nav>
            </section>
          )}

          {/* Skeleton Wash Placeholder for Hourly / 7-Day when cold loading */}
          {activePlace && !weather && loading && (
            <div aria-hidden="true" className="space-y-8 py-4">
              <div className="pencil-rule" />
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-4 py-4">
                {[0, 1, 2, 3, 4, 5].map((idx) => (
                  <div key={idx} className="h-24 rounded-2xl wash-skeleton" />
                ))}
              </div>
              <div className="pencil-rule" />
              <div className="space-y-3 py-4">
                {[0, 1, 2, 3, 4].map((idx) => (
                  <div key={idx} className="h-11 rounded-xl wash-skeleton" />
                ))}
              </div>
            </div>
          )}

          {/* Empty Offline / Uncached Error State (never shows fabricated fallback data) */}
          {activePlace && !weather && !loading && (isOffline || apiError) && (
            <section className="my-8 py-10 text-center">
              <p className="font-editorial italic text-xl text-[var(--ink-walnut)]">
                {isOffline
                  ? `İnternet bağlantısı yok ve ${locationDisplayName} için kayıtlı tahmin bulunamadı.`
                  : `${locationDisplayName} için doğrulanmış hava verileri şu an alınamıyor.`}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleManualRefresh}
                  className="btn-almanac-primary"
                >
                  Tekrar dene
                </button>
                {canReturnToPrevious && lastWorkingPlace && (
                  <button
                    type="button"
                    onClick={handleReturnToPrevious}
                    className="btn-almanac-secondary"
                  >
                    Önceki şehre dön: {lastWorkingPlace.name}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  className="btn-almanac-ghost text-[var(--ink-walnut)]"
                >
                  Şehir ara
                </button>
              </div>
            </section>
          )}

          {/* Editorial Flow */}
          {weather && (
            <>
              <div className="pencil-rule" />
              <HourlySkyArc
                hourly={weather.hourly}
                unit={unit}
                paperTone={surfaceTone}
                precipitationBannerCue={insights?.precipitation.hourlyBannerCue}
                currentSky={currentSky ?? undefined}
                latitude={weather.place.latitude}
                longitude={weather.place.longitude}
                utcOffsetSeconds={weather.utcOffsetSeconds}
                scenesByHour={FLAGS.scrubV2 ? scenesByHour : undefined}
                hideTimeRelativeCues={isVeryStaleData}
              />
              <div className="pencil-rule" />
              <SevenDayLedger
                daily={weather.daily}
                unit={unit}
                paperTone={surfaceTone}
              />
              <div className="pencil-rule" />
              <AtmosphericNotes
                current={weather.current}
                today={todayForecast}
                airQuality={weather.airQuality}
                unit={unit}
                insights={insights}
                paperTone={surfaceTone}
                latitude={weather.place.latitude}
                longitude={weather.place.longitude}
                utcOffsetSeconds={weather.utcOffsetSeconds}
                sourceName={weather.source}
                fetchedAtMs={weather.fetchedAt}
                isStale={isStaleData}
                gpsAccuracyMeters={activeGpsAccuracy}
                gpsTimestampMs={activeGpsTimestamp}
                verificationReport={verificationReport}
                verifying={verifyingModels || refreshing}
                onOpenInspector={handleOpenInspector}
                onReverify={handleReverifyAction}
              />
            </>
          )}
        </div>
      </main>

      <footer className="relative z-10 mx-auto max-w-5xl px-4 sm:px-8 pb-mobile-nav">
        <div className="pencil-rule mb-5" />
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--ink-pencil)]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Alder &amp; Sky</span>
            {statusLine && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums text-[var(--ink-walnut)]">{statusLine}</span>
              </>
            )}
            {activePlace && (
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={refreshing}
                className="btn-almanac-ghost px-2 text-xs text-[var(--ink-walnut)] hover:text-[var(--ink-accent)]"
              >
                <RefreshPenIcon spinning={refreshing} className="h-3.5 w-3.5" />
                <span className="underline decoration-[var(--rule-pencil)] underline-offset-4">
                  Yenile
                </span>
              </button>
            )}
            <PWAInstallButton variant="footer" />
          </div>

          <span>{savedPlaces.length} kayıtlı yer</span>
        </div>
      </footer>

      <MobileBottomNav
        activeSection={activeMobileSection}
        visible={Boolean(weather && !debugIcons && !debugSky && !debugAmbient)}
        onSelectSection={handleSelectMobileSection}
      />

      <UpdateNotice
        suppressed={
          searchOpen ||
          verificationInspectorOpen ||
          permissionGuideOpen ||
          paletteOpen ||
          debugIcons ||
          debugSky ||
          debugAmbient
        }
      />

      {searchOpen && (
        <Suspense fallback={null}>
          <LazyCitySearchOverlay
            isOpen={searchOpen}
            isOffline={isOffline}
            savedPlaces={savedPlaces}
            savedTemps={savedTemps}
            activePlaceId={activePlace?.id ?? null}
            unit={unit}
            onClose={() => setSearchOpen(false)}
            onSelectPlace={handleSelectPlace}
            onToggleSavePlace={handleToggleSavePlace}
          />
        </Suspense>
      )}

      {verificationInspectorOpen && (
        <Suspense fallback={null}>
          <LazyVerificationInspectorModal
            isOpen={verificationInspectorOpen}
            place={activePlace}
            weather={weather}
            report={verificationReport}
            unit={unit}
            verifying={verifyingModels || refreshing}
            onClose={() => setVerificationInspectorOpen(false)}
            onReverify={() => void handleReverify()}
          />
        </Suspense>
      )}

      {permissionGuideOpen && (
        <Suspense fallback={null}>
          <LazyLocationPermissionSheet
            isOpen={permissionGuideOpen}
            geoState={geoState}
            locating={locating}
            locatingIp={locatingIp}
            ipError={ipLocationError}
            onClose={() => setPermissionGuideOpen(false)}
            onRetryGps={handleLocateMe}
            onUseApproximateIp={() => void handleUseApproximateIpLocation()}
            onOpenSearch={handleOpenSearch}
          />
        </Suspense>
      )}

      <ArtErrorBoundary artId="scrub-theme" silent>
        <ScrubThemeAndDebugDriver
          scenesByHour={scenesByHour}
          liveScene={effectiveScene}
          liveCondition={effectiveCondition}
          paperTheme={paperTheme}
          surfaceTone={surfaceTone}
          skyThemeControllerRef={skyThemeControllerRef}
          hasInlineSkyVarsRef={hasInlineSkyVarsRef}
          disabled={debugIcons || debugSky || debugAmbient}
        />
      </ArtErrorBoundary>

      {import.meta.env.DEV &&
        DevPerfOverlay &&
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('debug') === 'perf' && (
          <Suspense fallback={null}>
            <DevPerfOverlay />
          </Suspense>
        )}

      {import.meta.env.DEV &&
        DevA11yAuditOverlay &&
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('debug') === 'a11y' && (
          <Suspense fallback={null}>
            <DevA11yAuditOverlay />
          </Suspense>
        )}

      {import.meta.env.DEV &&
        DevSoakDebugRunner &&
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('debug') === 'soak' && (
          <Suspense fallback={null}>
            <DevSoakDebugRunner onOverrideScene={setSoakSceneOverride} />
          </Suspense>
        )}
    </div>
  );
}
