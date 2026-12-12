import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { getPaperThemeOption } from '../services/paperThemeService';
import { PaperThemeId, TimeOfDayTone } from '../types/weather';
import { PalettePenIcon } from './WatercolorWeatherGlyph';

const loadPaperPalettePanel = () =>
  import('./PaperPalettePanel').then((m) => ({ default: m.PaperPalettePanel }));

const LazyPaperPalettePanel = lazy(loadPaperPalettePanel);

interface PaperPalettePopoverProps {
  paperTheme: PaperThemeId;
  locationTone: TimeOfDayTone;
  onChangePaperTheme: (themeId: PaperThemeId) => void;
  onOpenChange?: (open: boolean) => void;
}

export function PaperPalettePopover({
  paperTheme,
  locationTone,
  onChangePaperTheme,
  onOpenChange,
}: PaperPalettePopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  // Idle prefetch panel chunk after first meaningful paint
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => {
        void loadPaperPalettePanel();
      }, { timeout: 4000 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => {
      void loadPaperPalettePanel();
    }, 2000);
    return () => window.clearTimeout(timer);
  }, []);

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

      {open && (
        <Suspense fallback={null}>
          <LazyPaperPalettePanel
            paperTheme={paperTheme}
            locationTone={locationTone}
            activeOption={activeOption}
            onSelectTheme={(themeId) => {
              onChangePaperTheme(themeId);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
