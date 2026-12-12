import { useEffect, useRef, useState } from 'react';
import { convertTemp, searchPlaces } from '../services/weatherApi';
import { PlaceSearchResult, SavedPlace, TemperatureUnit } from '../types/weather';
import {
  BookmarkPenIcon,
  ClosePenIcon,
  PinPenIcon,
  SearchPenIcon,
} from './WatercolorWeatherGlyph';

interface CitySearchOverlayProps {
  isOpen: boolean;
  isOffline?: boolean;
  savedPlaces: SavedPlace[];
  savedTemps: Record<string, number>;
  activePlaceId: string | null;
  unit: TemperatureUnit;
  onClose: () => void;
  onSelectPlace: (place: SavedPlace) => void;
  onToggleSavePlace: (place: SavedPlace) => void;
}

export function CitySearchOverlay({
  isOpen,
  isOffline = false,
  savedPlaces,
  savedTemps,
  activePlaceId,
  unit,
  onClose,
  onSelectPlace,
  onToggleSavePlace,
}: CitySearchOverlayProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setResults([]);
      setSearchError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }

    if (isOffline) {
      setResults([]);
      setSearching(false);
      setSearchError(
        'Çevrimdışı görünüyorsunuz — aşağıdan kayıtlı bir yer seçin veya arama yapmak için bağlanın.'
      );
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    setSearchError(null);

    const debounce = window.setTimeout(async () => {
      try {
        const list = await searchPlaces(trimmed, controller.signal);
        setResults(list);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setSearchError('Konum araması şu an yapılamıyor.');
        }
      } finally {
        setSearching(false);
      }
    }, 240);

    return () => {
      controller.abort();
      window.clearTimeout(debounce);
    };
  }, [query, isOpen, isOffline]);

  if (!isOpen) return null;

  const isPlaceSaved = (candidate: PlaceSearchResult | SavedPlace) =>
    savedPlaces.some(
      (p) =>
        p.id === candidate.id ||
        (Math.abs(p.latitude - candidate.latitude) < 0.05 &&
          Math.abs(p.longitude - candidate.longitude) < 0.05)
    );

  const toSavedPlace = (item: PlaceSearchResult): SavedPlace => ({
    id: item.id,
    name: item.name,
    admin1: item.admin1,
    admin2: item.admin2,
    country: item.country,
    latitude: item.latitude,
    longitude: item.longitude,
    elevation: item.elevation,
    timezone: item.timezone,
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Hava durumu konumu ara"
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/45 backdrop-blur-xs md:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-sheet-enter relative flex w-full max-w-2xl max-h-[90vh] md:max-h-[82vh] flex-col overflow-hidden rounded-t-[var(--radius-sheet)] md:rounded-[var(--radius-sheet)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] almanac-card-shadow pb-safe">
        <div
          aria-hidden="true"
          className="mx-auto mt-3 mb-1 h-1.5 w-10 shrink-0 rounded-full bg-[var(--rule-pencil)] md:hidden"
        />

        {/* Soft background watercolor wash behind search sheet header */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-10 left-1/2 h-40 w-full -translate-x-1/2 opacity-35"
          style={{
            background:
              'radial-gradient(ellipse 70% 60% at 50% 35%, rgba(143, 174, 194, 0.25) 0%, rgba(242, 223, 159, 0.16) 45%, transparent 80%)',
          }}
        />

        {/* Header + Sticky Search Field */}
        <div className="relative px-5 pt-3 pb-3 sm:px-6 sm:pt-5 border-b border-[var(--rule-pencil)]/70">
          <div className="flex items-center justify-between gap-4 pb-2.5">
            <h2 className="font-editorial text-xl sm:text-2xl font-medium text-[var(--ink-umber)]">
              Bir yer bulun
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Aramayı kapat"
              className="btn-almanac-icon"
            >
              <ClosePenIcon className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-3 rounded-[var(--radius-control)] border border-[var(--rule-pencil)] bg-[var(--paper-wash)]/55 px-3 focus-within:border-[var(--ink-sky)] transition-colors">
            <SearchPenIcon className="h-4 w-4 shrink-0 text-[var(--ink-pencil)]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Şehir, ilçe veya semt yazın..."
              className="w-full min-h-[44px] bg-transparent text-base text-[var(--ink-umber)] placeholder:text-[var(--ink-pencil)]/80 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="btn-almanac-ghost px-2 text-xs text-[var(--ink-pencil)]"
              >
                Temizle
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Search Results & Saved Places Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5 space-y-6">
          {query.trim().length >= 2 && (
            <div>
              <p className="text-xs text-[var(--ink-pencil)] mb-2.5">
                {searching ? 'Ufuklarda aranıyor...' : 'Eşleşen yerler'}
              </p>

              {searchError && (
                <p className="text-sm text-[var(--ink-accent)] py-2">{searchError}</p>
              )}

              {!searching && !searchError && results.length === 0 && (
                <p className="font-editorial italic text-base text-[var(--ink-walnut)] py-3">
                  &ldquo;{query.trim()}&rdquo; için sonuç bulunamadı. Yakın bir şehir veya ilçe deneyin.
                </p>
              )}

              <ul className="divide-y divide-[var(--rule-pencil)]/60">
                {results.map((item) => {
                  const saved = isPlaceSaved(item);
                  const placeObj = toSavedPlace(item);
                  const latStr = `${Math.abs(item.latitude).toFixed(2)}° ${item.latitude >= 0 ? 'K' : 'G'}`;
                  const lonStr = `${Math.abs(item.longitude).toFixed(2)}° ${item.longitude >= 0 ? 'D' : 'B'}`;
                  const elevStr =
                    item.elevation !== null ? `rakım ${Math.round(item.elevation)} m` : undefined;

                  return (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-2 transition-colors hover:bg-[var(--paper-wash)]/70 px-2 -mx-2 rounded-[var(--radius-control)]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectPlace(placeObj);
                          onClose();
                        }}
                        className="flex flex-1 min-h-[44px] items-center gap-3 text-left cursor-pointer"
                      >
                        <PinPenIcon className="h-4 w-4 shrink-0 text-[var(--ink-sky)]" />
                        <div className="min-w-0">
                          <span className="font-editorial text-lg text-[var(--ink-umber)] block truncate">
                            {item.name}
                          </span>
                          <span className="block text-xs text-[var(--ink-pencil)] truncate">
                            {[item.admin2, item.admin1, item.country, `${latStr}, ${lonStr}`, elevStr]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleSavePlace(placeObj)}
                        aria-label={
                          saved ? `${item.name} kayıtlı yerlerden çıkar` : `${item.name} konumunu kaydet`
                        }
                        className="btn-almanac-ghost text-xs text-[var(--ink-walnut)] hover:text-[var(--ink-accent)]"
                      >
                        <BookmarkPenIcon filled={saved} className="h-4 w-4 text-[var(--ink-accent)]" />
                        <span>{saved ? 'Kaydedildi' : 'Kaydet'}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Saved Places Ledger */}
          <div>
            <div className="flex items-baseline justify-between mb-2.5">
              <h3 className="text-xs font-medium text-[var(--ink-pencil)]">
                Kayıtlı yerler
              </h3>
              <span className="text-xs tabular-nums text-[var(--ink-pencil)]">
                {savedPlaces.length} kayıtlı
              </span>
            </div>

            {savedPlaces.length === 0 ? (
              <p className="text-sm italic text-[var(--ink-pencil)] py-2">
                Henüz kayıtlı bir şehriniz yok. Yukarıdan arayıp &ldquo;Kaydet&rdquo; ile ekleyebilirsiniz.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--rule-pencil)]/60">
                {savedPlaces.map((place) => {
                  const isActive = place.id === activePlaceId;
                  const rawTemp = savedTemps[place.id];

                  return (
                    <li
                      key={place.id}
                      className={`flex items-center justify-between gap-3 py-2 px-2 -mx-2 rounded-[var(--radius-control)] transition-colors ${
                        isActive ? 'bg-[var(--paper-wash)]/85' : 'hover:bg-[var(--paper-wash)]/55'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectPlace(place);
                          onClose();
                        }}
                        className="flex flex-1 min-h-[44px] items-center justify-between gap-4 text-left cursor-pointer min-w-0"
                      >
                        <div className="min-w-0">
                          <span className="font-editorial text-lg text-[var(--ink-umber)]">
                            {place.name}
                          </span>
                          <span className="ml-2 text-xs text-[var(--ink-pencil)]">
                            {[place.admin1, place.country].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                        {typeof rawTemp === 'number' && (
                          <span className="font-editorial text-xl tabular-nums text-[var(--ink-umber)] shrink-0">
                            {convertTemp(rawTemp, unit)}°
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleSavePlace(place)}
                        aria-label={`${place.name} konumunu kaldır`}
                        className="btn-almanac-ghost px-2.5 text-xs text-[var(--ink-pencil)] hover:text-[var(--ink-accent)]"
                      >
                        Kaldır
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
