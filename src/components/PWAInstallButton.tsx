import { useEffect, useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { ClosePenIcon, InstallPenIcon } from './WatercolorWeatherGlyph';

interface PWAInstallButtonProps {
  variant?: 'header' | 'footer';
}

export function PWAInstallButton({ variant = 'footer' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIOSGuide]);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Uygulamayı cihazına yükle"
        title="Uygulamayı yükle"
        className={
          variant === 'header'
            ? 'btn-almanac-icon sm:w-auto sm:px-2.5 text-xs font-medium text-[var(--ink-sky)]'
            : 'btn-almanac-ghost'
        }
      >
        <InstallPenIcon className="h-4 w-4 text-[var(--ink-sky)] shrink-0" />
        <span
          className={
            variant === 'header'
              ? 'hidden sm:inline'
              : 'underline decoration-[var(--ink-sky)]/45 underline-offset-4'
          }
        >
          {variant === 'header' ? 'Yükle' : 'Uygulamayı yükle'}
        </span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Ana ekrana ekleme rehberini aç"
          title="Ana ekrana ekle"
          className={
            variant === 'header'
              ? 'btn-almanac-icon sm:w-auto sm:px-2.5 text-xs font-medium text-[var(--ink-sky)]'
              : 'btn-almanac-ghost'
          }
        >
          <InstallPenIcon className="h-4 w-4 text-[var(--ink-sky)] shrink-0" />
          <span
            className={
              variant === 'header'
                ? 'hidden sm:inline'
                : 'underline decoration-[var(--ink-sky)]/45 underline-offset-4'
            }
          >
            {variant === 'header' ? 'Yükle' : 'Ana ekrana ekle'}
          </span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="iOS ana ekrana ekleme rehberi"
            className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/45 backdrop-blur-xs md:p-5"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowIOSGuide(false);
            }}
          >
            <div className="animate-sheet-enter w-full md:max-w-sm rounded-t-[var(--radius-sheet)] md:rounded-[var(--radius-sheet)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] px-6 pt-3 pb-6 pb-safe text-left almanac-card-shadow">
              <div
                aria-hidden="true"
                className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[var(--rule-pencil)] md:hidden"
              />
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-editorial text-xl font-medium text-[var(--ink-umber)]">
                  Ana Ekrana Ekle
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Kapat"
                  className="btn-almanac-icon"
                >
                  <ClosePenIcon className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2.5 text-sm leading-relaxed text-[var(--ink-walnut)] list-decimal list-inside">
                <li>
                  Safari araç çubuğundaki <strong className="font-medium text-[var(--ink-umber)]">Paylaş</strong> simgesine dokunun.
                </li>
                <li>
                  Aşağı kaydırıp <strong className="font-medium text-[var(--ink-umber)]">Ana Ekrana Ekle</strong> seçeneğini seçin.
                </li>
                <li>
                  Açılan pencereden konum izni isteğini onaylayarak yerel GPS verilerini test edin.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="btn-almanac-primary mt-5 w-full"
              >
                Anlaşıldı
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
