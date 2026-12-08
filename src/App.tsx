import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlmanacHeader } from './components/AlmanacHeader';
import { AtmosphericNotes } from './components/AtmosphericNotes';
import { CitySearchOverlay } from './components/CitySearchOverlay';
import { FunctionalStateBanner } from './components/FunctionalStateBanner';
import { HourlySkyArc } from './components/HourlySkyArc';
import { PaperTextureLayer } from './components/PaperTextureLayer';
import { SevenDayLedger } from './components/SevenDayLedger';
import { WatercolorHeroIllustration } from './components/WatercolorCanvasWidgets';
import { WatercolorSkyStage } from './components/WatercolorSkyStage';
import { BookmarkPenIcon, RefreshPenIcon } from './components/WatercolorWeatherGlyph';
import {
  convertTemp,
  fetchQuickCurrentSnapshot,
  fetchWeatherForPlace,
  formatCoordinates,
  formatLocalClock,
  formatLocalDate,
  formatUpdatedTime,
  getAtmosphereTheme,
  getGeolocationPermissionState,
  hasAttemptedInitialGeo,
  isCacheFresh,
  loadActivePlaceId,
  loadSavedPlaces,
  loadUnitPreference,
  markInitialGeoAttempted,
  persistActivePlaceId,
  persistSavedPlaces,
  persistUnitPreference,
  readCachedWeather,
  requestCurrentLocation,
  writeCachedWeather,
} from './services/weatherApi';
import { analyzeWeather } from './services/weatherLogicEngine';
import { SavedPlace, TemperatureUnit, WeatherBundle } from './types/weather';

export default function App() {
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>(() => loadSavedPlaces());
  const [activePlace, setActivePlace] = useState<SavedPlace>(() => {
    const initialList = loadSavedPlaces();
    const activeId = loadActivePlaceId(initialList);
    return initialList.find((p) => p.id === activeId) ?? initialList[0];
  });
  const [unit, setUnit] = useState<TemperatureUnit>(() => loadUnitPreference());

  const [weather, setWeather] = useState<WeatherBundle | null>(() =>
    readCachedWeather(activePlace.id)
  );
  const [loading, setLoading] = useState<boolean>(() => !readCachedWeather(activePlace.id));
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [isCachedData, setIsCachedData] = useState<boolean>(() => {
    const cached = readCachedWeather(activePlace.id);
    return Boolean(cached && !isCacheFresh(cached));
  });
  const [justRefreshedAt, setJustRefreshedAt] = useState<number | null>(null);

  const [apiError, setApiError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [permissionDenied, setPermissionDenied] = useState<boolean>(false);
  const [locationUnavailable, setLocationUnavailable] = useState<boolean>(false);
  const [locating, setLocating] = useState<boolean>(false);
  const [lastWorkingPlace, setLastWorkingPlace] = useState<SavedPlace | null>(() =>
    readCachedWeather(activePlace.id) ? activePlace : null
  );
  const [clockTick, setClockTick] = useState<number>(0);

  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [savedTemps, setSavedTemps] = useState<Record<string, number>>({});
  const refreshAbortRef = useRef<AbortController | null>(null);

  // Load forecast with 10-minute fresh cache gate, offline resilience & deduplication
  const loadPlaceWeather = useCallback(
    async (place: SavedPlace, options?: { manualRefresh?: boolean; signal?: AbortSignal }) => {
      const cached = readCachedWeather(place.id);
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

      // Skip network call if within 10-minute fresh cache window and not manually refreshed
      if (fresh && !options?.manualRefresh) {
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
          Boolean(options?.manualRefresh)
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
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setIsOffline(true);
          } else {
            setApiError('Open-Meteo hava durumu servisine şu an ulaşılamıyor.');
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

  // Check geolocation permission and request GPS coordinates on first arrival
  const triggerLocationDetection = useCallback(async (manual = false) => {
    setLocating(true);
    setLocationUnavailable(false);
    const permState = await getGeolocationPermissionState();
    if (permState === 'denied') {
      setLocating(false);
      setPermissionDenied(true);
      return;
    }

    const outcome = await requestCurrentLocation();
    setLocating(false);

    if (outcome.status === 'granted') {
      setPermissionDenied(false);
      setLocationUnavailable(false);
      setJustRefreshedAt(null);
      setActivePlace(outcome.place);
    } else if (outcome.status === 'denied') {
      setPermissionDenied(true);
    } else if (manual) {
      setLocationUnavailable(true);
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((t) => t + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!hasAttemptedInitialGeo()) {
      markInitialGeoAttempted();
      void triggerLocationDetection(false);
    }
  }, [triggerLocationDetection]);

  useEffect(() => {
    const controller = new AbortController();
    void loadPlaceWeather(activePlace, { signal: controller.signal });
    return () => controller.abort();
  }, [activePlace, loadPlaceWeather]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      void loadPlaceWeather(activePlace, { manualRefresh: true });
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

  useEffect(() => {
    if (isOffline) return;
    const controller = new AbortController();
    savedPlaces.forEach(async (place) => {
      const snap = await fetchQuickCurrentSnapshot(place, controller.signal);
      if (snap) {
        setSavedTemps((prev) => ({
          ...prev,
          [place.id]: snap.temperature,
        }));
      }
    });
    return () => controller.abort();
  }, [savedPlaces, isOffline]);

  const handleManualRefresh = () => {
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;
    void loadPlaceWeather(activePlace, { manualRefresh: true, signal: controller.signal });
  };

  const handleSelectPlace = (place: SavedPlace) => {
    setJustRefreshedAt(null);
    setLocationUnavailable(false);
    setActivePlace(place);
    if (savedPlaces.some((p) => p.id === place.id)) {
      persistActivePlaceId(place.id);
    }
  };

  const canReturnToPrevious = Boolean(
    lastWorkingPlace && lastWorkingPlace.id !== activePlace.id
  );
  const handleReturnToPrevious = () => {
    if (lastWorkingPlace && lastWorkingPlace.id !== activePlace.id) {
      handleSelectPlace(lastWorkingPlace);
    }
  };

  const handleToggleSavePlace = (place: SavedPlace) => {
    setSavedPlaces((prev) => {
      const exists = prev.some(
        (p) =>
          p.id === place.id ||
          (Math.abs(p.latitude - place.latitude) < 0.05 &&
            Math.abs(p.longitude - place.longitude) < 0.05)
      );
      let next: SavedPlace[];
      if (exists) {
        if (prev.length <= 1) return prev;
        next = prev.filter(
          (p) =>
            p.id !== place.id &&
            !(
              Math.abs(p.latitude - place.latitude) < 0.05 &&
              Math.abs(p.longitude - place.longitude) < 0.05
            )
        );
      } else {
        next = [place, ...prev].slice(0, 6);
      }
      persistSavedPlaces(next);
      return next;
    });
  };

  const handleToggleUnit = () => {
    setUnit((prev) => {
      const next: TemperatureUnit = prev === 'C' ? 'F' : 'C';
      persistUnitPreference(next);
      return next;
    });
  };

  const isCurrentSaved = savedPlaces.some(
    (p) =>
      p.id === activePlace.id ||
      (Math.abs(p.latitude - activePlace.latitude) < 0.05 &&
        Math.abs(p.longitude - activePlace.longitude) < 0.05)
  );

  const theme = useMemo(() => {
    if (!weather) {
      return getAtmosphereTheme(1, true);
    }
    return getAtmosphereTheme(weather.current.weatherCode, weather.current.isDay);
  }, [weather]);

  const todayForecast = weather?.daily[0];
  const insights = useMemo(() => {
    if (!weather) return null;
    return analyzeWeather(weather, unit);
  }, [weather, unit]);

  const localDate = useMemo(() => {
    void clockTick;
    return weather ? formatLocalDate(weather.timezone, weather.utcOffsetSeconds) : '';
  }, [weather, clockTick]);
  const localClock = useMemo(() => {
    void clockTick;
    return weather ? formatLocalClock(weather.timezone, weather.utcOffsetSeconds) : '';
  }, [weather, clockTick]);

  const locationDisplayName = activePlace.isGeolocated
    ? 'Algılanan Konum'
    : activePlace.name;

  const activeElevation = weather?.elevation ?? activePlace.elevation ?? null;
  const locationMetaLine = useMemo(() => {
    const parts: string[] = [];
    if (activePlace.isGeolocated) {
      parts.push(formatCoordinates(activePlace.latitude, activePlace.longitude));
      parts.push('Bölgesel tahmin ağı');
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
  }, [activePlace, activeElevation, localDate, localClock]);

  const mobileMetaParts = useMemo(() => {
    const parts: string[] = [];
    if (activePlace.isGeolocated) {
      parts.push(formatCoordinates(activePlace.latitude, activePlace.longitude));
    } else {
      const shortRegion = activePlace.country || activePlace.admin1;
      if (shortRegion) parts.push(shortRegion);
    }
    if (localDate) parts.push(localDate);
    if (localClock) parts.push(localClock);
    return parts;
  }, [activePlace, localDate, localClock]);

  const statusLine = useMemo(() => {
    if (refreshing) return 'Hava verileri yenileniyor…';
    if (isCachedData && weather?.fetchedAt) {
      return `${formatUpdatedTime(weather.fetchedAt)} tarihli kayıtlı veri`;
    }
    if (justRefreshedAt) {
      return `${formatUpdatedTime(justRefreshedAt)} itibarıyla yenilendi`;
    }
    if (weather?.fetchedAt) {
      return `Son güncelleme ${formatUpdatedTime(weather.fetchedAt)}`;
    }
    return '';
  }, [refreshing, isCachedData, justRefreshedAt, weather?.fetchedAt]);

  return (
    <div id="top" className="relative min-h-screen bg-[#FBF8F1] text-[#2F2721]">
      <PaperTextureLayer />

      <AlmanacHeader
        savedPlaces={savedPlaces}
        activePlaceId={activePlace.id}
        savedTemps={savedTemps}
        unit={unit}
        locating={locating}
        onSelectPlace={handleSelectPlace}
        onLocateMe={() => void triggerLocationDetection(true)}
        onOpenSearch={() => setSearchOpen(true)}
        onToggleUnit={handleToggleUnit}
      />

      <FunctionalStateBanner
        permissionDenied={permissionDenied}
        locationUnavailable={locationUnavailable}
        isOffline={isOffline}
        apiError={apiError}
        hasCachedData={Boolean(weather)}
        cachedAtMs={weather?.fetchedAt}
        previousPlaceName={canReturnToPrevious ? lastWorkingPlace?.name : null}
        onReturnToPrevious={canReturnToPrevious ? handleReturnToPrevious : undefined}
        onRetryLocation={() => void triggerLocationDetection(true)}
        onOpenSearch={() => setSearchOpen(true)}
        onRetryFetch={handleManualRefresh}
        onDismissPermissionDenied={() => setPermissionDenied(false)}
        onDismissLocationUnavailable={() => setLocationUnavailable(false)}
      />

      <main className="relative z-10 pb-14">
        <WatercolorSkyStage
          weatherCode={weather?.current.weatherCode ?? 1}
          isDay={weather?.current.isDay ?? true}
          windSpeed={weather?.current.windSpeed ?? 0}
        />

        <div className="mx-auto max-w-5xl px-5 sm:px-8 -mt-[106px] md:-mt-12 relative z-20">
          {/* 1. CURRENT WEATHER */}
          <section aria-label="Anlık hava durumu" className="pb-6 md:pb-9">
            {/* Dedicated Mobile First-Class Hero: compact header -> centered large watercolor -> hero temperature -> quiet saved cities strip */}
            <div className="md:hidden">
              <div className="flex flex-col items-center text-center">
                {mobileMetaParts.length > 0 && (
                  <p className="flex flex-wrap items-center justify-center gap-x-2 text-xs text-[#5A4E43]">
                    {mobileMetaParts.map((part, idx) => (
                      <span key={`${part}-${idx}`} className="inline-flex items-center gap-2">
                        {idx > 0 && (
                          <span aria-hidden="true" className="text-[#6B5E52]">·</span>
                        )}
                        <span className={part === localClock ? 'tabular-nums' : undefined}>
                          {part}
                        </span>
                      </span>
                    ))}
                  </p>
                )}

                <div className="mt-0.5 flex items-center justify-center gap-1.5">
                  <h1 className="font-editorial text-[2rem] leading-tight font-medium tracking-tight text-[#2F2721] text-balance">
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
                      title={isCurrentSaved ? 'Almanakta kayıtlı' : 'Konumu kaydet'}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#9E5338] active:bg-[#F5EFE3]/80 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#4E748C]"
                    >
                      <BookmarkPenIcon filled={isCurrentSaved} className="h-5 w-5" />
                    </button>
                  )}
                </div>

                {weather && (
                  <p className="text-sm font-medium text-[#455866]">
                    {theme.conditionTitle}
                  </p>
                )}

                {activePlace.isGeolocated && (
                  <p className="mt-1 text-xs text-[#6B5E52] max-w-[36ch]">
                    Tahmin, sokak ölçeğindeki mikro iklimlerden ziyade bu koordinatların bölgesel verilerini yansıtır.
                  </p>
                )}
              </div>

              {weather ? (
                <div className="mt-1 flex flex-col items-center text-center">
                  <WatercolorHeroIllustration
                    weatherCode={weather.current.weatherCode}
                    isDay={weather.current.isDay}
                    windSpeed={weather.current.windSpeed ?? 0}
                    conditionLabel={theme.conditionTitle}
                    width={252}
                    height={180}
                    className="mx-auto -my-1"
                  />

                  <div className="flex items-baseline justify-center gap-1.5">
                    <span className="font-editorial text-[4.5rem] leading-[0.88] tracking-tight tabular-nums text-[#2F2721]">
                      {convertTemp(weather.current.temperature, unit)}°
                    </span>
                    <span className="font-editorial text-xl text-[#6B5E52]">
                      {unit}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-sm text-[#5A4E43]">
                    {weather.current.apparentTemperature !== null && (
                      <span className="tabular-nums">
                        Hissedilen {convertTemp(weather.current.apparentTemperature, unit)}°
                      </span>
                    )}
                    {weather.current.apparentTemperature !== null && todayForecast && (
                      <span aria-hidden="true" className="text-[#6B5E52]">·</span>
                    )}
                    {todayForecast && (
                      <span className="tabular-nums">
                        En düşük {convertTemp(todayForecast.tempMin, unit)}° · En yüksek{' '}
                        {convertTemp(todayForecast.tempMax, unit)}°
                      </span>
                    )}
                  </div>

                  {insights && (
                    <p className="mt-3 font-editorial italic text-[17px] leading-snug text-[#2F2721]/90 max-w-[34ch]">
                      {insights.primaryInsight.message}
                    </p>
                  )}
                </div>
              ) : loading ? (
                <div className="flex items-center justify-center gap-3 py-10">
                  <span className="h-4 w-4 rounded-full bg-[#8FAEC2]/55 animate-wash-drift" />
                  <p className="text-base font-editorial italic text-[#6B5E52]">
                    {locationDisplayName} için gökyüzü okunuyor…
                  </p>
                </div>
              ) : null}
            </div>

            {/* Desktop Editorial Two-Column Hero */}
            <div className="hidden md:flex flex-row items-end justify-between gap-6">
              <div className="max-w-xl">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-[#5A4E43]">
                  {locationMetaLine.map((part, idx) => (
                    <span key={`${part}-${idx}`} className="inline-flex items-center gap-2">
                      {idx > 0 && (
                        <span aria-hidden="true" className="text-[#6B5E52]">·</span>
                      )}
                      <span className={part === localClock ? 'tabular-nums' : undefined}>{part}</span>
                    </span>
                  ))}
                </div>

                <div className="mt-1.5 flex items-center gap-2.5">
                  <h1 className="font-editorial text-5xl lg:text-[3.25rem] font-medium tracking-tight text-[#2F2721] text-balance">
                    {locationDisplayName}
                  </h1>
                  {!activePlace.isGeolocated && (
                    <button
                      type="button"
                      onClick={() => handleToggleSavePlace(activePlace)}
                      aria-label={
                        isCurrentSaved
                          ? `${activePlace.name} kayıtlı yerlerden çıkar`
                          : `${activePlace.name} konumunu almanağa kaydet`
                      }
                      title={isCurrentSaved ? 'Almanakta kayıtlı' : 'Konumu kaydet'}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#9E5338] hover:bg-[#F5EFE3]/80 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#4E748C]"
                    >
                      <BookmarkPenIcon filled={isCurrentSaved} className="h-5 w-5" />
                    </button>
                  )}
                </div>

                {activePlace.isGeolocated && (
                  <p className="mt-1 text-xs text-[#6B5E52]">
                    Tahmin, sokak ölçeğindeki mikro iklimlerden ziyade bu koordinatların bölgesel model verilerini yansıtır.
                  </p>
                )}

                {insights && (
                  <p className="mt-3 font-editorial italic text-xl leading-relaxed text-[#2F2721]/90 max-w-prose">
                    {insights.primaryInsight.message}
                  </p>
                )}
              </div>

              {weather ? (
                <div className="flex flex-row items-center gap-5 justify-end">
                  <WatercolorHeroIllustration
                    weatherCode={weather.current.weatherCode}
                    isDay={weather.current.isDay}
                    windSpeed={weather.current.windSpeed ?? 0}
                    conditionLabel={theme.conditionTitle}
                  />
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-editorial text-[5.5rem] lg:text-[6.25rem] leading-[0.9] tracking-tight tabular-nums text-[#2F2721]">
                        {convertTemp(weather.current.temperature, unit)}°
                      </span>
                      <span className="font-editorial text-2xl text-[#6B5E52]">
                        {unit}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-2.5 text-sm text-[#5A4E43]">
                      <span className="font-medium text-[#2F2721]">
                        {theme.conditionTitle}
                      </span>
                      {weather.current.apparentTemperature !== null && (
                        <>
                          <span aria-hidden="true" className="text-[#6B5E52]">·</span>
                          <span className="tabular-nums">
                            Hissedilen {convertTemp(weather.current.apparentTemperature, unit)}°
                          </span>
                        </>
                      )}
                      {todayForecast && (
                        <>
                          <span aria-hidden="true" className="text-[#6B5E52]">·</span>
                          <span className="tabular-nums">
                            En düşük {convertTemp(todayForecast.tempMin, unit)}° · En yüksek{' '}
                            {convertTemp(todayForecast.tempMax, unit)}°
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ) : loading ? (
                <div className="flex items-center gap-3 py-4">
                  <span className="h-4 w-4 rounded-full bg-[#8FAEC2]/55 animate-wash-drift" />
                  <p className="text-base font-editorial italic text-[#6B5E52]">
                    {locationDisplayName} için gökyüzü okunuyor…
                  </p>
                </div>
              ) : null}
            </div>

            {/* Quiet mobile thumb-scroll strip tucked right below the hero */}
            <nav
              aria-label="Kayıtlı yerler"
              className="mt-4 flex md:hidden items-center gap-4 overflow-x-auto no-scrollbar snap-x snap-proximity touch-pan-x pb-1"
            >
              {savedPlaces.map((place) => {
                const isActive = place.id === activePlace.id;
                const rawTemp = savedTemps[place.id];
                return (
                  <button
                    key={place.id}
                    type="button"
                    onClick={() => handleSelectPlace(place)}
                    data-active={isActive}
                    className={`pigment-underline snap-start min-h-[44px] px-1 text-sm whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive ? 'font-medium text-[#2F2721]' : 'text-[#5A4E43]'
                    }`}
                  >
                    {place.name}
                    {typeof rawTemp === 'number' && (
                      <span className="ml-1.5 tabular-nums text-[#6B5E52]">
                        {convertTemp(rawTemp, unit)}°
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </section>

          {/* Empty Offline / Uncached Error State (never shows fabricated fallback data) */}
          {!weather && !loading && (isOffline || apiError) && (
            <section className="my-8 py-10 text-center">
              <p className="font-editorial italic text-xl text-[#5A4E43]">
                {isOffline
                  ? `İnternet bağlantısı yok ve ${locationDisplayName} için kayıtlı tahmin bulunamadı.`
                  : `${locationDisplayName} için doğrulanmış hava verileri şu an alınamıyor.`}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-4">
                <button
                  type="button"
                  onClick={handleManualRefresh}
                  className="min-h-[44px] px-4 text-sm font-medium text-[#2F2721] underline decoration-[#9E5338] underline-offset-4 cursor-pointer"
                >
                  Tekrar dene
                </button>
                {canReturnToPrevious && lastWorkingPlace && (
                  <button
                    type="button"
                    onClick={handleReturnToPrevious}
                    className="min-h-[44px] px-4 text-sm font-medium text-[#2F2721] underline decoration-[#4E748C] underline-offset-4 cursor-pointer"
                  >
                    Önceki şehre dön: {lastWorkingPlace.name}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  className="min-h-[44px] px-4 text-sm text-[#5A4E43] underline decoration-[#6B5E52]/50 underline-offset-4 cursor-pointer"
                >
                  Başka bir yer seçin
                </button>
              </div>
            </section>
          )}

          {/* Four-Part Editorial Flow */}
          {weather && (
            <>
              <div className="pencil-rule" />
              <HourlySkyArc
                hourly={weather.hourly}
                unit={unit}
                precipitationBannerCue={insights?.precipitation.hourlyBannerCue}
              />
              <div className="pencil-rule" />
              <SevenDayLedger daily={weather.daily} unit={unit} />
              <div className="pencil-rule" />
              <AtmosphericNotes
                current={weather.current}
                today={todayForecast}
                unit={unit}
                insights={insights}
                latitude={weather.place.latitude}
                longitude={weather.place.longitude}
                utcOffsetSeconds={weather.utcOffsetSeconds}
              />
            </>
          )}
        </div>
      </main>

      <footer className="relative z-10 mx-auto max-w-5xl px-5 sm:px-8 pb-10">
        <div className="pencil-rule mb-5" />
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#6B5E52]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span>Alder &amp; Sky</span>
            {statusLine && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums text-[#5A4E43]">{statusLine}</span>
              </>
            )}
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="inline-flex min-h-[44px] items-center gap-1.5 px-2 text-[#5A4E43] hover:text-[#9E5338] disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#4E748C]"
            >
              <RefreshPenIcon spinning={refreshing} className="h-3.5 w-3.5" />
              <span className="underline decoration-[#9C8269]/45 underline-offset-4">
                Yenile
              </span>
            </button>
          </div>

          <span>
            Open-Meteo canlı meteoroloji verileri · {savedPlaces.length} kayıtlı yer
          </span>
        </div>
      </footer>

      <CitySearchOverlay
        isOpen={searchOpen}
        isOffline={isOffline}
        savedPlaces={savedPlaces}
        savedTemps={savedTemps}
        activePlaceId={activePlace.id}
        unit={unit}
        onClose={() => setSearchOpen(false)}
        onSelectPlace={handleSelectPlace}
        onToggleSavePlace={handleToggleSavePlace}
      />
    </div>
  );
}
