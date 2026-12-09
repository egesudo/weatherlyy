import { useEffect, useRef, useState } from 'react';
import {
  formatLocationToneTurkish,
  getPaperThemeOption,
  PAPER_THEMES,
} from '../services/paperThemeService';
import { PaperThemeId, TimeOfDayTone } from '../types/weather';
import { ClosePenIcon, PalettePenIcon } from './WatercolorWeatherGlyph';

interface PaperPalettePopoverProps {
  paperTheme: PaperThemeId;
  locationTone: TimeOfDayTone;
  onChangePaperTheme: (themeId: PaperThemeId) => void;
}

export function PaperPalettePopover({
  paperTheme,
  locationTone,
  onChangePaperTheme,
}: PaperPalettePopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const activeOption = getPaperThemeOption(paperTheme);

  const renderThemeChoices = () => (
    <div className="space-y-1">
      {PAPER_THEMES.map((option) => {
        const selected = option.id === paperTheme;
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => {
              onChangePaperTheme(option.id);
              setOpen(false);
            }}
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
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Sayfa arka plan rengi (${activeOption.label})`}
        title={`Arka plan paleti: ${activeOption.label}`}
        className="btn-almanac-icon md:w-auto md:px-2.5 text-sm"
      >
        {paperTheme === 'auto' ? (
          <PalettePenIcon className="h-4 w-4 text-[var(--ink-walnut)]" />
        ) : (
          <span
            aria-hidden="true"
            className="h-3.5 w-3.5 rounded-full border border-[var(--rule-pencil)] shrink-0"
            style={{ backgroundColor: activeOption.previewBg }}
          />
        )}
        <span className="hidden md:inline">Palet</span>
      </button>

      {/* Desktop Anchored Popover */}
      {open && (
        <div
          role="dialog"
          aria-label="Arka plan kağıt seçenekleri"
          className="hidden md:block absolute right-0 top-full mt-2 w-[324px] rounded-[var(--radius-card)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] p-3.5 shadow-lg z-50"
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
      )}

      {/* Mobile Bottom Sheet */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Arka plan kağıt seçenekleri"
          className="md:hidden fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="animate-sheet-enter w-full rounded-t-[var(--radius-sheet)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] px-5 pt-3 pb-6 pb-safe shadow-xl">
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
                onClick={() => setOpen(false)}
                aria-label="Paleti kapat"
                className="btn-almanac-icon"
              >
                <ClosePenIcon className="h-4 w-4" />
              </button>
            </div>

            {renderThemeChoices()}
          </div>
        </div>
      )}
    </div>
  );
}
