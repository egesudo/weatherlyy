import { convertTemp } from '../services/weatherApi';
import { SavedPlace, TemperatureUnit } from '../types/weather';
import { LocatePenIcon, SearchPenIcon } from './WatercolorWeatherGlyph';

interface AlmanacHeaderProps {
  savedPlaces: SavedPlace[];
  activePlaceId: string;
  savedTemps: Record<string, number>;
  unit: TemperatureUnit;
  locating: boolean;
  onSelectPlace: (place: SavedPlace) => void;
  onLocateMe: () => void;
  onOpenSearch: () => void;
  onToggleUnit: () => void;
}

export function AlmanacHeader({
  savedPlaces,
  activePlaceId,
  savedTemps,
  unit,
  locating,
  onSelectPlace,
  onLocateMe,
  onOpenSearch,
  onToggleUnit,
}: AlmanacHeaderProps) {
  return (
    <header className="relative z-30 w-full">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-2 sm:px-8 sm:py-5">
        {/* Zone 1: Single-line editorial wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="font-editorial text-xl sm:text-2xl font-medium tracking-tight text-[#2F2721] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4E748C]"
        >
          Alder &amp; Sky
        </a>

        {/* Zone 2: Saved places unboxed typographic navigation (desktop) */}
        <nav
          aria-label="Kayıtlı yerler"
          className="hidden md:flex items-center gap-6 overflow-x-auto no-scrollbar py-1"
        >
          {savedPlaces.slice(0, 5).map((place) => {
            const isActive = place.id === activePlaceId;
            const rawTemp = savedTemps[place.id];
            const tempStr =
              typeof rawTemp === 'number' ? `${convertTemp(rawTemp, unit)}°` : '';

            return (
              <button
                key={place.id}
                type="button"
                onClick={() => onSelectPlace(place)}
                data-active={isActive}
                className={`pigment-underline min-h-[40px] px-1 text-sm transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4E748C] ${
                  isActive
                    ? 'font-medium text-[#2F2721]'
                    : 'text-[#5A4E43] hover:text-[#2F2721]'
                }`}
              >
                <span>{place.name}</span>
                {tempStr && (
                  <span className="ml-1.5 tabular-nums text-[#6B5E52]">{tempStr}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Locate, Search & Unit switcher */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onLocateMe}
            disabled={locating}
            title="Mevcut konumu kullan"
            aria-label="Mevcut konumu bul"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 px-2 text-sm text-[#5A4E43] transition-colors duration-150 hover:text-[#2F2721] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E748C]"
          >
            <LocatePenIcon className={`h-4 w-4 ${locating ? 'text-[#4E748C]' : 'text-[#5A4E43]'}`} />
            <span className="hidden lg:inline">{locating ? 'Konum bulunuyor…' : 'Konum'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSearch}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 px-2 text-sm text-[#5A4E43] transition-colors duration-150 hover:text-[#2F2721] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E748C]"
            aria-label="Konum ara"
          >
            <SearchPenIcon className="h-4 w-4 text-[#5A4E43]" />
            <span className="hidden sm:inline">Ara</span>
          </button>

          <span aria-hidden="true" className="h-4 w-px bg-[#D9CFC0]" />

          <button
            type="button"
            onClick={onToggleUnit}
            aria-label={`Sıcaklık birimini değiştir, şu an ${unit === 'C' ? 'Santigrat' : 'Fahrenhayt'}`}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-2 text-sm font-medium tabular-nums text-[#2F2721] transition-colors duration-150 hover:text-[#9E5338] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4E748C]"
          >
            <span className={unit === 'C' ? 'text-[#9E5338] underline decoration-[#C47557]/50 underline-offset-4' : 'text-[#6B5E52]'}>
              °C
            </span>
            <span className="mx-1 text-[#D9CFC0]">/</span>
            <span className={unit === 'F' ? 'text-[#9E5338] underline decoration-[#C47557]/50 underline-offset-4' : 'text-[#6B5E52]'}>
              °F
            </span>
          </button>
        </div>
      </div>
      <div className="mx-auto max-w-5xl px-5 sm:px-8">
        <div className="pencil-rule" />
      </div>
    </header>
  );
}
