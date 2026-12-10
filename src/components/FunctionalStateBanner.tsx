import { GpsStage } from '../services/geolocationService';
import { formatUpdatedTime } from '../services/weatherApi';
import { GeolocationStatusState } from '../types/weather';
import {
  ClosePenIcon,
  LocatePenIcon,
  PinPenIcon,
  SearchPenIcon,
} from './WatercolorWeatherGlyph';

interface FunctionalStateBannerProps {
  geoState: GeolocationStatusState;
  geoBannerDismissed: boolean;
  locating: boolean;
  gpsStage: GpsStage | null;
  locatingIp: boolean;
  ipLocationError: string | null;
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
  onOpenPermissionGuide: () => void;
  onUseApproximateIp: () => void;
  onOpenSearch: () => void;
  onRetryFetch: () => void;
  onDismissGeoBanner: () => void;
  onDismissGpsUpdatedNotice: () => void;
}

export function FunctionalStateBanner({
  geoState,
  geoBannerDismissed,
  locating,
  gpsStage,
  locatingIp,
  ipLocationError,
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
  onOpenPermissionGuide,
  onUseApproximateIp,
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
    !locatingIp &&
    !ipLocationError &&
    !gpsUpdatedNotice &&
    !showGeoPromptBanner &&
    !isOffline &&
    !apiError &&
    !(hasCachedData && isStaleData)
  ) {
    return null;
  }

  const renderGeoMessage = (): {
    title: string;
    text: string;
    canRetryGps: boolean;
    showGuideButton: boolean;
    showOpenStandalone: boolean;
    showIpFallback: boolean;
    toneBg: string;
    toneText: string;
  } | null => {
    switch (geoState) {
      case 'not_requested':
        return {
          title: 'Konum İzni ve GPS Algılama',
          text: 'Bulunduğunuz bölgeye ait canlı hava durumu verilerini doğrudan GPS koordinatlarınızla çekebilmek için tek dokunuşla konum izni verebilirsiniz.',
          canRetryGps: true,
          showGuideButton: false,
          showOpenStandalone: false,
          showIpFallback: true,
          toneBg: 'bg-[var(--banner-sky)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'denied':
        return {
          title: 'Konum İzni Tarayıcı Tarafından Engelli',
          text: 'Tarayıcı güvenlik kuralları gereği reddedilen izni site tek başına açamaz; aşağıdaki rehberle izni açabilir veya yaklaşık ağ konumuyla devam edebilirsiniz.',
          canRetryGps: true,
          showGuideButton: true,
          showOpenStandalone: false,
          showIpFallback: true,
          toneBg: 'bg-[var(--banner-warn)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'timeout':
        return {
          title: 'GPS Sinyali Zaman Aşımına Uğradı',
          text: 'Yüksek doğruluklu ve ağ destekli GPS yanıt veremedi. Açık alanda tekrar deneyebilir veya yaklaşık ağ konumunu kullanabilirsiniz.',
          canRetryGps: true,
          showGuideButton: true,
          showOpenStandalone: false,
          showIpFallback: true,
          toneBg: 'bg-[var(--banner-warn)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'unavailable':
        return {
          title: 'Cihaz Konumu Şu Anda Alınamıyor',
          text: 'Cihaz GPS servisi geçici olarak konum bildiremedi. Tekrar deneyebilir, yaklaşık ağ konumunu kullanabilir veya şehir arayabilirsiniz.',
          canRetryGps: true,
          showGuideButton: true,
          showOpenStandalone: false,
          showIpFallback: true,
          toneBg: 'bg-[var(--banner-warn)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'unsupported':
        return {
          title: 'Tarayıcı GPS Desteği Bulunamadı',
          text: 'Bu tarayıcı cihaz konum servisini desteklemiyor. Yaklaşık ağ konumuyla veya şehir arayarak devam edebilirsiniz.',
          canRetryGps: false,
          showGuideButton: false,
          showOpenStandalone: false,
          showIpFallback: true,
          toneBg: 'bg-[var(--banner-warn)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'insecure_context':
        return {
          title: 'Güvenli Bağlantı (HTTPS) Gerekli',
          text: 'Konum erişimi için uygulamanın HTTPS veya localhost üzerinden açılması gerekir. Yaklaşık ağ konumuyla devam edebilirsiniz.',
          canRetryGps: false,
          showGuideButton: false,
          showOpenStandalone: true,
          showIpFallback: true,
          toneBg: 'bg-[var(--banner-err)]',
          toneText: 'text-[var(--ink-umber)]',
        };
      case 'embedded_blocked':
        return {
          title: 'Gömülü Önizleme Konumu Engelliyor',
          text: 'Bu sayfa gömülü çerçeve içinde açıldığı için konum engelleniyor olabilir. Doğrudan sekmede açabilir veya yaklaşık ağ konumuyla devam edebilirsiniz.',
          canRetryGps: true,
          showGuideButton: true,
          showOpenStandalone: true,
          showIpFallback: true,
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
          <span>
            {gpsStage === 'coarse_fallback'
              ? 'Yüksek doğruluklu GPS yanıt vermedi; Wi-Fi ve ağ destekli konum belirleniyor…'
              : 'Konumunuz GPS ile belirleniyor…'}
          </span>
        </div>
      )}

      {locatingIp && !locating && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-[var(--radius-card)] bg-[var(--banner-sky)] px-4 py-2.5 text-sm text-[var(--ink-umber)]"
        >
          <PinPenIcon className="h-4 w-4 text-[var(--ink-accent)] shrink-0" />
          <span>Yaklaşık ağ (IP) konumu belirleniyor…</span>
        </div>
      )}

      {ipLocationError && !locatingIp && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] bg-[var(--banner-warn)] px-4 py-2 text-sm text-[var(--ink-umber)]"
        >
          <span className="min-w-0 leading-snug">{ipLocationError}</span>
          <button
            type="button"
            onClick={onOpenSearch}
            className="btn-almanac-ghost text-xs text-[var(--ink-umber)] underline decoration-[var(--rule-pencil)] underline-offset-4"
          >
            Şehir ara
          </button>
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
          className={`rounded-[var(--radius-card)] border border-[var(--rule-pencil)]/75 px-4 py-3 text-sm ${geoInfo.toneBg} ${geoInfo.toneText}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex items-start gap-2.5">
              <LocatePenIcon className="h-4 w-4 text-[var(--ink-sky)] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-medium text-[var(--ink-umber)] leading-snug">
                  {geoInfo.title}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-walnut)]">
                  {geoInfo.text}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onDismissGeoBanner}
              aria-label="Konum bildirimini kapat"
              className="btn-almanac-icon text-[var(--ink-pencil)] shrink-0 -mr-1.5 -mt-1.5"
            >
              <ClosePenIcon className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {geoInfo.canRetryGps && (
              <button
                type="button"
                onClick={onRequestLocation}
                disabled={locating}
                className="btn-almanac-primary min-h-[44px] px-3.5 py-1.5 text-xs"
              >
                <LocatePenIcon className="h-3.5 w-3.5 text-[var(--ink-sky)]" />
                <span>
                  {geoState === 'not_requested'
                    ? 'Konumumu Algıla ve İzin Ver'
                    : 'Tekrar İzin Dene'}
                </span>
              </button>
            )}

            {geoInfo.showGuideButton && (
              <button
                type="button"
                onClick={onOpenPermissionGuide}
                className="btn-almanac-secondary min-h-[44px] px-3 py-1.5 text-xs"
              >
                <span>Nasıl İzin Verilir?</span>
              </button>
            )}

            {geoInfo.showOpenStandalone && (
              <a
                href={topUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-almanac-secondary min-h-[38px] px-3 py-1.5 text-xs"
              >
                <span>Doğrudan sekmede aç</span>
              </a>
            )}

            {geoInfo.showIpFallback && (
              <button
                type="button"
                onClick={onUseApproximateIp}
                disabled={locatingIp || locating}
                className="btn-almanac-ghost min-h-[38px] px-2.5 text-xs text-[var(--ink-umber)] underline decoration-[var(--ink-accent)]/60 underline-offset-4"
              >
                <PinPenIcon className="h-3.5 w-3.5 text-[var(--ink-accent)]" />
                <span>Yaklaşık Ağ Konumu</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenSearch}
              className="btn-almanac-ghost min-h-[38px] px-2.5 text-xs text-[var(--ink-walnut)] underline decoration-[var(--rule-pencil)] underline-offset-4"
            >
              <SearchPenIcon className="h-3.5 w-3.5" />
              <span>Şehir ara</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
