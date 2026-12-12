import { useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useScrubMode } from '../state/scrubStore';
import { ClosePenIcon } from './WatercolorWeatherGlyph';

interface UpdateNoticeProps {
  suppressed?: boolean;
}

export function UpdateNotice({ suppressed = false }: UpdateNoticeProps) {
  const [dismissedInSession, setDismissedInSession] = useState(false);
  const scrubMode = useScrubMode();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh || dismissedInSession || suppressed || scrubMode === 'scrubbing') {
    return null;
  }

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label="Uygulama güncellemesi hazır"
      className="fixed bottom-[4.75rem] md:bottom-4 right-3 left-3 md:left-auto z-40 mx-auto md:mx-0 max-w-sm rounded-[var(--radius-card)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] px-3.5 py-2 text-xs text-[var(--ink-umber)] almanac-card-shadow sky-surface-transition animate-sheet-enter"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-[var(--ink-umber)]">
          Yeni sürüm hazır
        </span>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              void updateServiceWorker(true);
            }}
            className="btn-almanac-ghost px-2.5 text-xs font-medium text-[var(--ink-sky)] underline decoration-[var(--ink-sky)]/55 underline-offset-4"
          >
            Yenile
          </button>

          <button
            type="button"
            onClick={() => {
              setDismissedInSession(true);
              setNeedRefresh(false);
            }}
            aria-label="Güncelleme bildirimini bu oturum için kapat"
            title="Kapat"
            className="btn-almanac-icon -mr-1.5 text-[var(--ink-pencil)] hover:text-[var(--ink-umber)]"
          >
            <ClosePenIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
}
