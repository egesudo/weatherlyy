import { formatUpdatedTime } from '../services/weatherApi';
import { ClosePenIcon } from './WatercolorWeatherGlyph';

interface FunctionalStateBannerProps {
  permissionDenied: boolean;
  locationUnavailable?: boolean;
  isOffline: boolean;
  apiError: string | null;
  hasCachedData: boolean;
  cachedAtMs?: number;
  previousPlaceName?: string | null;
  onReturnToPrevious?: () => void;
  onRetryLocation: () => void;
  onOpenSearch: () => void;
  onRetryFetch: () => void;
  onDismissPermissionDenied: () => void;
  onDismissLocationUnavailable?: () => void;
}

export function FunctionalStateBanner({
  permissionDenied,
  locationUnavailable = false,
  isOffline,
  apiError,
  hasCachedData,
  cachedAtMs,
  previousPlaceName,
  onReturnToPrevious,
  onRetryLocation,
  onOpenSearch,
  onRetryFetch,
  onDismissPermissionDenied,
  onDismissLocationUnavailable,
}: FunctionalStateBannerProps) {
  const cachedTimeStr = cachedAtMs ? formatUpdatedTime(cachedAtMs) : '';

  if (!permissionDenied && !locationUnavailable && !isOffline && !apiError) {
    return null;
  }

  return (
    <div className="mx-auto max-w-5xl px-5 sm:px-8 pt-3 relative z-20 space-y-2">
      {isOffline && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#D5E2EA]/48 px-4 py-2 text-sm text-[#2F2721]"
        >
          <span>
            İnternet bağlantısı yok
            {hasCachedData && cachedTimeStr
              ? ` · ${cachedTimeStr} saatli kayıtlı tahmin gösteriliyor`
              : ' · Canlı hava durumu için bağlantıyı yenileyin'}
          </span>
          <div className="flex items-center gap-3">
            {!hasCachedData && previousPlaceName && onReturnToPrevious && (
              <button
                type="button"
                onClick={onReturnToPrevious}
                className="min-h-[44px] px-2 text-xs font-medium text-[#2F2721] underline decoration-[#9C8269]/60 underline-offset-4 hover:text-[#9E5338] cursor-pointer"
              >
                Önceki şehre dön: {previousPlaceName}
              </button>
            )}
            <button
              type="button"
              onClick={onRetryFetch}
              className="min-h-[44px] px-2 text-xs font-medium text-[#455866] underline decoration-[#455866]/50 underline-offset-4 hover:text-[#2F2721] cursor-pointer"
            >
              Tekrar dene
            </button>
          </div>
        </div>
      )}

      {!isOffline && apiError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#ECC9B9]/42 px-4 py-2 text-sm text-[#2F2721]"
        >
          <span>
            {apiError}
            {hasCachedData && cachedTimeStr
              ? ` ${cachedTimeStr} saatli kayıtlı veri gösteriliyor.`
              : ''}
          </span>
          <div className="flex items-center gap-3">
            {!hasCachedData && previousPlaceName && onReturnToPrevious && (
              <button
                type="button"
                onClick={onReturnToPrevious}
                className="min-h-[44px] px-2 text-xs font-medium text-[#2F2721] underline decoration-[#9C8269]/60 underline-offset-4 hover:text-[#9E5338] cursor-pointer"
              >
                Önceki şehre dön: {previousPlaceName}
              </button>
            )}
            <button
              type="button"
              onClick={onRetryFetch}
              className="min-h-[44px] px-2 text-xs font-medium text-[#9E5338] underline decoration-[#9E5338]/60 underline-offset-4 hover:text-[#2F2721] cursor-pointer"
            >
              Tekrar dene
            </button>
          </div>
        </div>
      )}

      {permissionDenied && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FAF0C8]/55 px-4 py-1.5 text-sm text-[#5A4E43]"
        >
          <span>
            Konum erişimi reddedildi — kayıtlı konumunuz gösteriliyor.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRetryLocation}
              className="min-h-[44px] px-2 text-xs font-medium text-[#2F2721] underline decoration-[#9C8269]/60 underline-offset-4 hover:text-[#9E5338] cursor-pointer"
            >
              Konumu yeniden dene
            </button>
            <span aria-hidden="true" className="text-[#D9CFC0]">·</span>
            <button
              type="button"
              onClick={onOpenSearch}
              className="min-h-[44px] px-2 text-xs font-medium text-[#2F2721] underline decoration-[#9C8269]/60 underline-offset-4 hover:text-[#9E5338] cursor-pointer"
            >
              Şehir ara
            </button>
            <button
              type="button"
              onClick={onDismissPermissionDenied}
              aria-label="Konum uyarısını kapat"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#6B5E52] hover:text-[#2F2721] cursor-pointer"
            >
              <ClosePenIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {!permissionDenied && locationUnavailable && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FAF0C8]/55 px-4 py-1.5 text-sm text-[#5A4E43]"
        >
          <span>
            Cihaz konumu şu an alınamadı — dilerseniz şehir arayabilirsiniz.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRetryLocation}
              className="min-h-[44px] px-2 text-xs font-medium text-[#2F2721] underline decoration-[#9C8269]/60 underline-offset-4 hover:text-[#9E5338] cursor-pointer"
            >
              Tekrar dene
            </button>
            <span aria-hidden="true" className="text-[#D9CFC0]">·</span>
            <button
              type="button"
              onClick={onOpenSearch}
              className="min-h-[44px] px-2 text-xs font-medium text-[#2F2721] underline decoration-[#9C8269]/60 underline-offset-4 hover:text-[#9E5338] cursor-pointer"
            >
              Şehir ara
            </button>
            {onDismissLocationUnavailable && (
              <button
                type="button"
                onClick={onDismissLocationUnavailable}
                aria-label="Konum uyarısını kapat"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#6B5E52] hover:text-[#2F2721] cursor-pointer"
              >
                <ClosePenIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
