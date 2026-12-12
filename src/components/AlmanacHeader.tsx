import { memo } from 'react';
import { convertTemp } from '../services/weatherApi';
import { PaperThemeId, SavedPlace, TemperatureUnit, TimeOfDayTone } from '../types/weather';
import { PaperPalettePopover } from './PaperPalettePopover';
import { PWAInstallButton } from './PWAInstallButton';
import { ClosePenIcon, LocatePenIcon, SearchPenIcon } from './WatercolorWeatherGlyph';

interface AlmanacHeaderProps {
  savedPlaces: SavedPlace[];
  activePlaceId: string | null;
  savedTemps: Record<string, number>;
  unit: TemperatureUnit;
  locating: boolean;
  paperTheme: PaperThemeId;
  locationTone: TimeOfDayTone;
  onSelectPlace: (place: SavedPlace) => void;
  onRemovePlace: (place: SavedPlace) => void;
  onLocateMe: () => void;
  onOpenSearch: () => void;
  onToggleUnit: () => void;
  onChangePaperTheme: (themeId: PaperThemeId) => void;
  onPaletteOpenChange?: (open: boolean) => void;
}

export const AlmanacHeader = memo(function AlmanacHeader({
  savedPlaces,
  activePlaceId,
  savedTemps,
  unit,
  locating,
  paperTheme,
  locationTone,
  onSelectPlace,
  onRemovePlace,
  onLocateMe,
  onOpenSearch,
  onToggleUnit,
  onChangePaperTheme,
  onPaletteOpenChange,
}: AlmanacHeaderProps) {
  return (
    <header className="sticky top-0 z-30 w-full bg-[var(--paper-ivory)]/92 backdrop-blur-md pt-safe md:relative md:bg-transparent md:backdrop-blur-none md:pt-0 sky-surface-transition">
      <div className="mx-auto flex h-12 md:h-auto max-w-5xl items-center justify-between gap-3 sm:gap-8 px-4 md:px-8 md:py-4">
        {/* Zone 1: Single-line editorial wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="font-editorial text-lg sm:text-2xl font-medium tracking-tight text-[var(--ink-umber)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ink-sky)]"
        >
          Alder &amp; Sky
        </a>

        {/* Zone 2: Desktop saved cities bar */}
        <nav
          aria-label="Kayıtlı şehirler"
          className="hidden md:flex items-center gap-3 overflow-x-auto no-scrollbar py-0.5 min-w-0"
        >
          {savedPlaces.slice(0, 5).map((place) => {
            const isActive = place.id === activePlaceId;
            const rawTemp = savedTemps[place.id];
            const tempStr =
              typeof rawTemp === 'number' ? `${convertTemp(rawTemp, unit)}°` : '';

            return (
              <div
                key={place.id}
                className="inline-flex items-center shrink-0"
              >
                <button
                  type="button"
                  onClick={() => onSelectPlace(place)}
                  data-active={isActive}
                  className={`pigment-underline min-h-[44px] px-1.5 text-sm transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink-sky)] ${
                    isActive
                      ? 'font-medium text-[var(--ink-umber)]'
                      : 'text-[var(--ink-walnut)] hover:text-[var(--ink-umber)]'
                  }`}
                >
                  <span>{place.name}</span>
                  {tempStr && (
                    <span className="ml-1.5 tabular-nums text-[var(--ink-pencil)]">{tempStr}</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onRemovePlace(place)}
                  aria-label={`${place.name} şehrini kaldır`}
                  title={`${place.name} kaldır`}
                  className="btn-almanac-icon -ml-1 text-[var(--ink-pencil)] hover:text-[var(--ink-accent)]"
                >
                  <ClosePenIcon className="h-3 w-3" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            onClick={onOpenSearch}
            className="btn-almanac-ghost text-xs underline decoration-[var(--rule-pencil)] underline-offset-4"
          >
            + Şehir ekle
          </button>
        </nav>

        {/* Zone 3: Top-level Install, Locate, Search, Palette & Unit switcher (all >=44px tap targets) */}
        <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
          <PWAInstallButton variant="header" />

          <button
            type="button"
            onClick={onLocateMe}
            disabled={locating}
            title="Mevcut konumu kullan"
            aria-label="Mevcut konumu bul"
            className="btn-almanac-icon lg:w-auto lg:px-2.5 text-sm"
          >
            <LocatePenIcon
              className={`h-4 w-4 ${locating ? 'text-[var(--ink-sky)]' : 'text-[var(--ink-walnut)]'}`}
            />
            <span className="hidden lg:inline">{locating ? 'Konum belirleniyor…' : 'Konum'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSearch}
            className="btn-almanac-icon sm:w-auto sm:px-2.5 text-sm"
            aria-label="Konum ara"
          >
            <SearchPenIcon className="h-4 w-4 text-[var(--ink-walnut)]" />
            <span className="hidden sm:inline">Ara</span>
          </button>

          <PaperPalettePopover
            paperTheme={paperTheme}
            locationTone={locationTone}
            onChangePaperTheme={onChangePaperTheme}
            onOpenChange={onPaletteOpenChange}
          />

          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--rule-pencil)]" />

          <button
            type="button"
            onClick={onToggleUnit}
            aria-label={`Sıcaklık birimini değiştir, şu an ${unit === 'C' ? 'Santigrat' : 'Fahrenhayt'}`}
            className="btn-almanac-icon w-auto px-2 text-sm font-medium tabular-nums text-[var(--ink-umber)] hover:text-[var(--ink-accent)]"
          >
            <span
              className={
                unit === 'C'
                  ? 'text-[var(--ink-accent)] underline decoration-[var(--ink-accent)]/55 underline-offset-4'
                  : 'text-[var(--ink-pencil)]'
              }
            >
              °C
            </span>
            <span className="mx-0.5 text-[var(--rule-pencil)]">/</span>
            <span
              className={
                unit === 'F'
                  ? 'text-[var(--ink-accent)] underline decoration-[var(--ink-accent)]/55 underline-offset-4'
                  : 'text-[var(--ink-pencil)]'
              }
            >
              °F
            </span>
          </button>
        </div>
      </div>
      <div className="mx-auto max-w-5xl px-4 md:px-8">
        <div className="pencil-rule" />
      </div>
    </header>
  );
});
