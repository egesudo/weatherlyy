import { memo } from 'react';
import {
  CalendarLedgerPenIcon,
  ClockArcPenIcon,
  CompassNotesPenIcon,
  SunArcPenIcon,
} from './WatercolorWeatherGlyph';

export type MobileSectionId = 'now' | 'hourly' | 'daily' | 'details';

interface MobileBottomNavProps {
  activeSection: MobileSectionId;
  visible: boolean;
  onSelectSection: (section: MobileSectionId) => void;
}

const NAV_ITEMS: Array<{
  id: MobileSectionId;
  label: string;
}> = [
  { id: 'now', label: 'Şimdi' },
  { id: 'hourly', label: 'Saatlik' },
  { id: 'daily', label: '7 Günlük' },
  { id: 'details', label: 'Ayrıntılar' },
];

export const MobileBottomNav = memo(function MobileBottomNav({
  activeSection,
  visible,
  onSelectSection,
}: MobileBottomNavProps) {
  if (!visible) return null;

  return (
    <nav
      aria-label="Hava durumu bölümleri"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-[var(--rule-pencil)]/85 bg-[var(--paper-ivory)]/94 backdrop-blur-md pb-safe sky-surface-transition"
    >
      <div className="mx-auto grid h-14 max-w-lg grid-cols-4 items-center px-2">
        {NAV_ITEMS.map((item) => {
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              aria-current={isActive ? 'location' : undefined}
              className={`relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-[var(--radius-control)] px-1 py-1 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink-sky)] ${
                isActive
                  ? 'text-[var(--ink-accent)]'
                  : 'text-[var(--ink-walnut)] active:bg-[var(--paper-wash)]/70'
              }`}
            >
              {item.id === 'now' && (
                <SunArcPenIcon active={isActive} className="h-[21px] w-[21px] shrink-0" />
              )}
              {item.id === 'hourly' && (
                <ClockArcPenIcon active={isActive} className="h-[21px] w-[21px] shrink-0" />
              )}
              {item.id === 'daily' && (
                <CalendarLedgerPenIcon active={isActive} className="h-[21px] w-[21px] shrink-0" />
              )}
              {item.id === 'details' && (
                <CompassNotesPenIcon active={isActive} className="h-[21px] w-[21px] shrink-0" />
              )}

              <span
                className={`text-[11px] leading-tight whitespace-nowrap ${
                  isActive ? 'font-medium' : 'font-normal'
                }`}
              >
                {item.label}
              </span>

              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0.5 h-0.5 w-4 rounded-full bg-[var(--ink-accent)]"
                />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
});
