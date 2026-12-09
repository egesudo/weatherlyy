import { GeolocationStatusState } from '../types/weather';
import { formatUpdatedTime } from '../services/weatherApi';
import { ClosePenIcon, LocatePenIcon } from './WatercolorWeatherGlyph';

interface FunctionalStateBannerProps {
  geoState: GeolocationStatusState;
  geoBannerDismissed: boolean;
  locating: boolean;
  gpsUpdatedNotice: boolean;
  isActivePlaceGeolocated: boolean;
  isOffline: boolean;
  apiError: string | null;
  hasCachedData: boolean;
  isStaleData: boolean;
  cachedAtMs?: number;
  previousPlaceName?: string | null;
  onReturnToPrevious?: () => void;
  onRequestLocation: () => void;
  onOpenSearch: () => void;
  onRetryFetch: () => void;
  onDismissGeoBanner: () => void;
  onDismissGpsUpdatedNotice: () => void;
}

export function FunctionalStateBanner({
  geoState,
  geoBannerDismissed,
  locating,
  gpsUpdatedNotice,
  isActivePlaceGeolocated,
  isOffline,
  apiError,
  hasCachedData,
  isStaleData,
  cachedAtMs,
  previousPlaceName,
  onReturnToPrevious,
  onRequestLocation,
  onOpenSearch,
  onRetryFetch,
  onDismissGeoBanner,
  onDismissGpsUpdatedNotice,
}: FunctionalStateBannerProps) {
  const cachedTimeStr = cachedAtMs ? formatUpdatedTime(cachedAtMs) : '';

  const showGeoPromptBanner =
    !geoBannerDismissed &&
    !locating &&
    geoState !== 'granted';

  if (
    !locating &&
    !gpsUpdatedNotice &&
    !showGeoPromptBanner &&
    !isOffline &&
    !apiError &&
    !(hasCachedData && isStaleData)
  ) {
    return null;
  }

  const renderGeoMessage = (): {
    text: string;
    canRetryGps: boolean;
    showOpenStandalone: boolean;
    toneBg: string;
    toneText: string;
  } | null => {
    switch (geoState) {
      case 'not_requested':
        return {
          text: 'Hava durumunu bulunduğunuz konuma göre gösterebilmemiz için konum iznine ihtiyacımız var.',
          canRetryGps: true,
          showOpenStandalone: false,
          toneBg: 'bg-[var(--banner-sky)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'denied':
        return {
          text: 'Konum izni reddedildi. Tarayıcı ayarlarından izin verebilir veya şehir arayabilirsiniz.',
          canRetryGps: true,
          showOpenStandalone: false,
          toneBg: 'bg-[var(--banner-warn)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'timeout':
        return {
          text: 'Konum bilgisi alınırken zaman aşımı oluştu. Tekrar deneyebilir veya şehir arayabilirsiniz.',
          canRetryGps: true,
          showOpenStandalone: false,
          toneBg: 'bg-[var(--banner-warn)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'unavailable':
        return {
          text: 'Konumunuz şu anda belirlenemedi. Şehir arayarak devam edebilirsiniz.',
          canRetryGps: true,
          showOpenStandalone: false,
          toneBg: 'bg-[var(--banner-warn)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'unsupported':
        return {
          text: 'Bu tarayıcı cihaz konum servisini desteklemiyor. Şehir arayabilirsiniz.',
          canRetryGps: false,
          showOpenStandalone: false,
          toneBg: 'bg-[var(--banner-warn)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'insecure_context':
        return {
          text: 'Konum erişimi için uygulamanın HTTPS veya localhost üzerinden açılması gerekir.',
          canRetryGps: false,
          showOpenStandalone: true,
          toneBg: 'bg-[var(--banner-err)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'embedded_blocked':
        return {
          text: 'Gömülü önizleme konum erişimini engelliyor olabilir. Doğrudan sekmede açabilir veya şehir arayabilirsiniz.',
          canRetryGps: true,
          showOpenStandalone: true,
          toneBg: 'bg-[var(--banner-err)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'granted':
      default:
        return null;
    }
  };

  const geoInfo = showGeoPromptBanner ? renderGeoMessage() : null;
  const topUrl = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-8 pt-3 relative z-20 space-y-2">
      {locating && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-[var(--radius-card)] bg-[var(--banner-sky)] px-4 py-2.5 text-sm text-[var(--ink-umber)]"
        >
          <LocatePenIcon className="h-4 w-4 text-[var(--ink-sky)] shrink-0" />
          <span>Konumunuz belirleniyor…</span>
        </div>
      )}

      {gpsUpdatedNotice && !locating && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[var(--radius-card)] bg-[var(--banner-ok)] px-4 py-1.5 text-sm text-[var(--ink-umber)]"
        >
          <span>Konumunuz ve hava durumu güncellendi.</span>
          <button
            type="button"
            onClick={onDismissGpsUpdatedNotice}
            aria-label="Güncelleme bildirimini kapat"
            className="btn-almanac-icon"
          >
            <ClosePenIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {isOffline && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] bg-[var(--banner-sky)] px-4 py-2 text-sm text-[var(--ink-umber)]"
        >
          <p className="min-w-0 leading-snug">
            <span className="font-medium text-[var(--ink-accent)]">Çevrimdışı</span>
            <span aria-hidden="true" className="mx-1.5 text-[var(--ink-pencil)]">·</span>
            <span>
              {hasCachedData
                ? `Önbellekteki son veriler gösteriliyor${cachedTimeStr ? ` (${cachedTimeStr})` : ''}.`
                : 'İnternet bağlantısı yok. Güncel hava durumu için bağlantınızı kontrol edin.'}
            </span>
          </p>
          <div className="flex items-center gap-1.5 shrink-0">
            {!hasCachedData && previousPlaceName && onReturnToPrevious && (
              <button
                type="button"
                onClick={onReturnToPrevious}
                className="btn-almanac-ghost text-xs text-[var(--ink-umber)] underline decoration-[var(--rule-pencil)] underline-offset-4"
              >
                Önceki şehre dön: {previousPlaceName}
              </button>
            )}
            <button
              type="button"
              onClick={onRetryFetch}
              className="btn-almanac-ghost text-xs underline decoration-[var(--ink-sky)]/50 underline-offset-4"
            >
              Tekrar dene
            </button>
          </div>
        </div>
      )}

      {!isOffline && apiError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] bg-[var(--banner-err)] px-4 py-2 text-sm text-[var(--ink-umber)]"
        >
          <p className="min-w-0 leading-snug">
            {hasCachedData && (
              <>
                <span className="font-medium text-[var(--ink-accent)]">Güncel değil</span>
                <span aria-hidden="true" className="mx-1.5 text-[var(--ink-pencil)]">·</span>
              </>
            )}
            <span>
              {isActivePlaceGeolocated
                ? 'Konumunuz belirlendi ancak hava durumu verilerine şu anda ulaşılamıyor.'
                : apiError}
              {hasCachedData && cachedTimeStr
                ? ` Önbellekteki veriler gösteriliyor (${cachedTimeStr}).`
                : ''}
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {!hasCachedData && previousPlaceName && onReturnToPrevious && (
              <button
                type="button"
                onClick={onReturnToPrevious}
                className="btn-almanac-ghost text-xs text-[var(--ink-umber)] underline decoration-[var(--rule-pencil)] underline-offset-4"
              >
                Önceki şehre dön: {previousPlaceName}
              </button>
            )}
            <button
              type="button"
              onClick={onRetryFetch}
              className="btn-almanac-ghost text-xs text-[var(--ink-accent)] underline decoration-[var(--ink-accent)]/60 underline-offset-4"
            >
              Tekrar dene
            </button>
            <button
              type="button"
              onClick={onOpenSearch}
              className="btn-almanac-ghost text-xs text-[var(--ink-umber)] underline decoration-[var(--rule-pencil)] underline-offset-4"
            >
              Şehir ara
            </button>
          </div>
        </div>
      )}

      {!isOffline && !apiError && hasCachedData && isStaleData && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] bg-[var(--banner-warn)] px-4 py-1.5 text-sm text-[var(--ink-umber)]"
        >
          <p className="min-w-0 leading-snug">
            <span className="font-medium text-[var(--ink-accent)]">Güncel değil</span>
            <span aria-hidden="true" className="mx-1.5 text-[var(--ink-pencil)]">·</span>
            <span>
              Önbellekteki son hava verileri gösteriliyor{cachedTimeStr ? ` (${cachedTimeStr})` : ''}; güncel veri yenileniyor.
            </span>
          </p>
          <button
            type="button"
            onClick={onRetryFetch}
            className="btn-almanac-ghost text-xs text-[var(--ink-umber)] underline decoration-[var(--rule-pencil)] underline-offset-4"
          >
            Şimdi yenile
          </button>
        </div>
      )}

      {geoInfo && (
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] px-4 py-1.5 text-sm ${geoInfo.toneBg} ${geoInfo.toneText}`}
        >
          <span className="min-w-0 leading-snug">{geoInfo.text}</span>
          <div className="flex flex-wrap items-center gap-1 shrink-0">
            {geoInfo.canRetryGps && (
              <button
                type="button"
                onClick={onRequestLocation}
                className="btn-almanac-ghost text-xs text-[var(--ink-umber)] underline decoration-[var(--ink-sky)]/70 underline-offset-4"
              >
                {geoState === 'not_requested' ? 'Konumumu kullan' : 'Tekrar dene'}
              </button>
            )}
            {geoInfo.showOpenStandalone && (
              <a
                href={topUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-almanac-ghost text-xs underline decoration-[var(--ink-sky)]/60 underline-offset-4"
              >
                Doğrudan sekmede aç
              </a>
            )}
            <span aria-hidden="true" className="text-[var(--rule-pencil)]">·</span>
            <button
              type="button"
              onClick={onOpenSearch}
              className="btn-almanac-ghost text-xs text-[var(--ink-umber)] underline decoration-[var(--rule-pencil)] underline-offset-4"
            >
              Şehir ara
            </button>
            <button
              type="button"
              onClick={onDismissGeoBanner}
              aria-label="Konum bildirimini kapat"
              className="btn-almanac-icon text-[var(--ink-pencil)]"
            >
              <ClosePenIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
