import {
  formatLocationToneTurkish,
  PAPER_THEMES,
  PaperThemeOption,
} from '../services/paperThemeService';
import { PaperThemeId, TimeOfDayTone } from '../types/weather';
import { ClosePenIcon } from './WatercolorWeatherGlyph';

interface PaperPalettePanelProps {
  paperTheme: PaperThemeId;
  locationTone: TimeOfDayTone;
  activeOption: PaperThemeOption;
  onSelectTheme: (themeId: PaperThemeId) => void;
  onClose: () => void;
}

export function PaperPalettePanel({
  paperTheme,
  locationTone,
  activeOption,
  onSelectTheme,
  onClose,
}: PaperPalettePanelProps) {
  const renderThemeChoices = () => (
    <div className="space-y-1">
      {PAPER_THEMES.map((option) => {
        const selected = option.id === paperTheme;
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => onSelectTheme(option.id)}
            aria-pressed={selected}
            className={`flex w-full min-h-[44px] items-center gap-3 rounded-[var(--radius-control)] px-2.5 py-2 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--ink-sky)] ${
              selected
                ? 'bg-[var(--paper-parchment)]/80 text-[var(--ink-umber)]'
                : 'hover:bg-[var(--paper-wash)]/75 text-[var(--ink-walnut)]'
            }`}
          >
            <span
              aria-hidden="true"
              className="relative h-8 w-8 shrink-0 overflow-hidden rounded-[var(--radius-chip)] border border-black/15"
              style={
                option.id === 'auto'
                  ? {
                      background:
                        'linear-gradient(135deg, #FBF8F1 0%, #F7EBDD 52%, #1E2436 53%, #2E3A5C 100%)',
                    }
                  : {
                      background: `linear-gradient(155deg, ${option.previewBg} 58%, ${option.previewWash} 100%)`,
                    }
              }
            >
              <span
                className="absolute right-1.5 bottom-1.5 h-2 w-2 rounded-full"
                style={{ backgroundColor: option.previewAccent }}
              />
            </span>

            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-[var(--ink-umber)]">
                  {option.label}
                </span>
                {selected && (
                  <span className="text-[11px] font-medium text-[var(--ink-sky)] whitespace-nowrap">
                    Seçili
                  </span>
                )}
              </span>
              <span className="block text-[11px] leading-snug text-[var(--ink-pencil)] truncate">
                {option.mood}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      {/* Desktop Anchored Popover */}
      <div
        role="dialog"
        aria-label="Arka plan kağıt seçenekleri"
        className="hidden md:block absolute right-0 top-full mt-2 w-[324px] rounded-[var(--radius-card)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] p-3.5 almanac-card-shadow z-50"
      >
        <div className="flex items-baseline justify-between gap-2 pb-2.5 mb-2.5 border-b border-[var(--rule-pencil)]/70">
          <span className="font-editorial text-sm font-medium text-[var(--ink-umber)]">
            Sayfa Atmosferi
          </span>
          <span className="text-[11px] text-[var(--ink-pencil)] whitespace-nowrap">
            {paperTheme === 'auto'
              ? `Konum · ${formatLocationToneTurkish(locationTone)}`
              : activeOption.label}
          </span>
        </div>

        {renderThemeChoices()}
      </div>

      {/* Mobile Bottom Sheet */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Arka plan kağıt seçenekleri"
        className="md:hidden fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-xs"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="animate-sheet-enter w-full rounded-t-[var(--radius-sheet)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] px-5 pt-3 pb-6 pb-safe almanac-card-shadow">
          <div
            aria-hidden="true"
            className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[var(--rule-pencil)]"
          />
          <div className="flex items-center justify-between gap-3 pb-3 mb-2 border-b border-[var(--rule-pencil)]/70">
            <div>
              <span className="font-editorial text-lg font-medium text-[var(--ink-umber)] block">
                Sayfa Atmosferi
              </span>
              <span className="text-xs text-[var(--ink-pencil)]">
                {paperTheme === 'auto'
                  ? `Konum · ${formatLocationToneTurkish(locationTone)}`
                  : activeOption.label}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Paleti kapat"
              className="btn-almanac-icon"
            >
              <ClosePenIcon className="h-4 w-4" />
            </button>
          </div>

          {renderThemeChoices()}
        </div>
      </div>
    </>
  );
}
