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
  activePlaceId: string;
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
    }, 40);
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
      setSearchError('Çevrimdışı görünüyorsunuz — aşağıdan kayıtlı bir yer seçin veya arama yapmak için bağlanın.');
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
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#FBF8F1]/92 backdrop-blur-sm px-4 pt-10 sm:pt-20 pb-8 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-2xl py-4">
        {/* Soft background watercolor wash behind search sheet */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-8 left-1/2 h-48 w-full -translate-x-1/2 opacity-40"
          style={{
            background:
              'radial-gradient(ellipse 70% 60% at 50% 35%, rgba(143, 174, 194, 0.25) 0%, rgba(242, 223, 159, 0.16) 45%, transparent 80%)',
          }}
        />

        <div className="relative flex items-center justify-between gap-4 pb-3">
          <h2 className="font-editorial text-2xl font-medium text-[#2F2721]">
            Bir yer bulun
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Aramayı kapat"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#5A4E43] hover:text-[#2F2721] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#4E748C]"
          >
            <ClosePenIcon className="h-5 w-5" />
          </button>
        </div>

        {/* Pencil-ruled search input */}
        <div className="relative flex items-center gap-3 border-b border-[#5A4E43]/35 pb-2.5 focus-within:border-[#4E748C]">
          <SearchPenIcon className="h-5 w-5 shrink-0 text-[#6B5E52]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Şehir, ilçe veya semt yazın..."
            className="w-full bg-transparent text-base sm:text-lg text-[#2F2721] placeholder:text-[#6B5E52]/80 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="min-h-[36px] px-2 text-xs text-[#6B5E52] hover:text-[#2F2721] cursor-pointer"
            >
              Temizle
            </button>
          )}
        </div>

        {/* Global Search Results */}
        {query.trim().length >= 2 && (
          <div className="mt-6">
            <p className="text-xs text-[#6B5E52] mb-3">
              {searching ? 'Ufuklarda aranıyor...' : 'Eşleşen yerler'}
            </p>

            {searchError && (
              <p className="text-sm text-[#9E5338] py-2">{searchError}</p>
            )}

            {!searching && !searchError && results.length === 0 && (
              <p className="font-editorial italic text-base text-[#5A4E43] py-3">
                &ldquo;{query.trim()}&rdquo; için sonuç bulunamadı. Yakın bir şehir veya ilçe deneyin.
              </p>
            )}

            <ul className="divide-y divide-[#D9CFC0]/60">
              {results.map((item) => {
                const saved = isPlaceSaved(item);
                const placeObj = toSavedPlace(item);
                const latStr = `${Math.abs(item.latitude).toFixed(2)}° ${item.latitude >= 0 ? 'K' : 'G'}`;
                const lonStr = `${Math.abs(item.longitude).toFixed(2)}° ${item.longitude >= 0 ? 'D' : 'B'}`;
                const elevStr = item.elevation !== null ? `rakım ${Math.round(item.elevation)} m` : undefined;

                return (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 py-2.5 transition-colors hover:bg-[#F5EFE3]/70 px-2 -mx-2 rounded-lg"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPlace(placeObj);
                        onClose();
                      }}
                      className="flex flex-1 min-h-[44px] items-center gap-3 text-left cursor-pointer"
                    >
                      <PinPenIcon className="h-4 w-4 shrink-0 text-[#4E748C]" />
                      <div>
                        <span className="font-editorial text-lg text-[#2F2721]">
                          {item.name}
                        </span>
                        <span className="block text-xs text-[#6B5E52]">
                          {[item.admin2, item.admin1, item.country, `${latStr}, ${lonStr}`, elevStr]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleSavePlace(placeObj)}
                      aria-label={saved ? `${item.name} kayıtlı yerlerden çıkar` : `${item.name} konumunu kaydet`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium text-[#5A4E43] hover:text-[#9E5338] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <BookmarkPenIcon filled={saved} className="h-4 w-4 text-[#9E5338]" />
                      <span>{saved ? 'Kaydedildi' : 'Kaydet'}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Saved Places Ledger */}
        <div className="mt-8">
          <div className="flex items-baseline justify-between mb-3">
            <h3 className="text-xs font-medium text-[#6B5E52]">
              Kayıtlı yerler
            </h3>
            <span className="text-xs text-[#6B5E52]">
              {savedPlaces.length} kayıtlı
            </span>
          </div>

          <ul className="divide-y divide-[#D9CFC0]/60">
            {savedPlaces.map((place) => {
              const isActive = place.id === activePlaceId;
              const rawTemp = savedTemps[place.id];

              return (
                <li
                  key={place.id}
                  className={`flex items-center justify-between gap-3 py-2.5 px-2 -mx-2 rounded-lg transition-colors ${
                    isActive ? 'bg-[#F5EFE3]/85' : 'hover:bg-[#F5EFE3]/55'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPlace(place);
                      onClose();
                    }}
                    className="flex flex-1 min-h-[44px] items-center justify-between gap-4 text-left cursor-pointer"
                  >
                    <div>
                      <span className="font-editorial text-lg text-[#2F2721]">
                        {place.name}
                      </span>
                      <span className="ml-2 text-xs text-[#6B5E52]">
                        {[place.admin1, place.country].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    {typeof rawTemp === 'number' && (
                      <span className="font-editorial text-xl tabular-nums text-[#2F2721]">
                        {convertTemp(rawTemp, unit)}°
                      </span>
                    )}
                  </button>

                  {savedPlaces.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onToggleSavePlace(place)}
                      aria-label={`${place.name} konumunu kaldır`}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-xs text-[#6B5E52] hover:text-[#9E5338] cursor-pointer"
                    >
                      Kaldır
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
