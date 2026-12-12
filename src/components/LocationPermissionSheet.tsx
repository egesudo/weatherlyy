import { useEffect } from 'react';
import {
  detectDeviceBrowserKind,
  isEmbeddedIframe,
} from '../services/geolocationService';
import { DeviceBrowserKind, GeolocationStatusState } from '../types/weather';
import {
  ClosePenIcon,
  LocatePenIcon,
  PinPenIcon,
  SearchPenIcon,
} from './WatercolorWeatherGlyph';

interface LocationPermissionSheetProps {
  isOpen: boolean;
  geoState: GeolocationStatusState;
  locating: boolean;
  locatingIp: boolean;
  ipError: string | null;
  onClose: () => void;
  onRetryGps: () => void;
  onUseApproximateIp: () => void;
  onOpenSearch: () => void;
}

function getGuideContent(
  browserKind: DeviceBrowserKind,
  geoState: GeolocationStatusState,
  embedded: boolean
): {
  title: string;
  subtitle: string;
  steps: string[];
  showStandaloneLink: boolean;
} {
  if (geoState === 'embedded_blocked' || embedded) {
    return {
      title: 'Gömülü Önizleme Konumu Engelliyor',
      subtitle:
        'Bu sayfa şu anda gömülü bir önizleme çerçevesi içinde çalışıyor. Mobil tarayıcılar güvenlik nedeniyle çerçeve içi GPS erişimini engelleyebilir.',
      steps: [
        'Aşağıdaki "Doğrudan Sekmede Aç" bağlantısıyla uygulamayı kendi tarayıcı sekmenizde açın.',
        'Açılan sekmede "Konumumu Algıla ve İzin Ver" düğmesine dokunup sistem onayını verin.',
        'İsterseniz geçici olarak "Yaklaşık Ağ Konumuyla Devam Et" seçeneğini kullanabilirsiniz.',
      ],
      showStandaloneLink: true,
    };
  }

  switch (browserKind) {
    case 'ios_pwa':
      return {
        title: 'iPhone / iPad Ana Ekran Konum İzni',
        subtitle:
          'Ana ekrana eklenen uygulamalarda konum izni daha önce reddedildiyse Safari Web Siteleri ayarından açmanız gerekir.',
        steps: [
          'Cihazınızda Ayarlar > Gizlilik ve Güvenlik > Konum Servisleri bölümüne girin ve açık olduğunu doğrulayın.',
          'Aynı ekranda aşağı kaydırıp Safari Web Siteleri > "Uygulamayı Kullanırken" veya "Sor" seçeneğini seçin.',
          'Bu ekrana geri döndüğünüzde izin otomatik algılanır; dilerseniz "Tekrar İzin Dene" düğmesine dokunun.',
        ],
        showStandaloneLink: false,
      };
    case 'ios_safari':
      return {
        title: 'iOS Safari Konum İzni Nasıl Açılır?',
        subtitle:
          'Tarayıcılar güvenlik gereği reddedilen konum iznini sitenin tek başına değiştirmesine izin vermez; 10 saniyede açabilirsiniz:',
        steps: [
          'Safari adres çubuğunun solundaki "aA" veya sayfa ayarları simgesine dokunun.',
          '"Web Sitesi Ayarları" menüsünü açıp Konum seçeneğini "İzin Ver" veya "Sor" yapın.',
          'Sorun sürerse iOS Ayarlar > Gizlilik ve Güvenlik > Konum Servisleri > Safari Web Siteleri yolunu açın.',
        ],
        showStandaloneLink: false,
      };
    case 'android_chrome':
      return {
        title: 'Android Chrome Konum İzni Nasıl Açılır?',
        subtitle:
          'Tarayıcılar güvenlik gereği engellenen izni sitenin kendiliğinden açmasına izin vermez. Ayarı açtıktan sonra uygulama otomatik güncellenir:',
        steps: [
          'Adres çubuğunun solundaki Ayarlar / Kilit simgesine dokunun.',
          '"İzinler" bölümüne girip Konum anahtarını açık hale getirin (veya "İzni sıfırla"ya dokunun).',
          'Telefonunuzun üst bildirim panelinden Konum (GPS) servisinin açık olduğundan emin olup aşağıdan "Tekrar İzin Dene"ye dokunun.',
        ],
        showStandaloneLink: false,
      };
    case 'desktop_safari':
      return {
        title: 'Safari Konum İzni Nasıl Açılır?',
        subtitle:
          'Reddedilen konum iznini tarayıcı ayarlarından tek tıkla geri açabilirsiniz:',
        steps: [
          'Üst menüden Safari > Bu Web Sitesi İçin Ayarlar (veya Ayarlar > Web Siteleri > Konum) yolunu açın.',
          'Bu site için Konum iznini "İzin Ver" olarak değiştirin.',
          'Pencereye döndüğünüzde GPS konumunuz otomatik algılanacaktır.',
        ],
        showStandaloneLink: false,
      };
    default:
      return {
        title: 'Tarayıcı Konum İzni Nasıl Açılır?',
        subtitle:
          'Tarayıcılar güvenlik gereği engellenen konum iznini sitenin otomatik açmasına izin vermez. Ayarı açıp geri döndüğünüzde GPS hemen başlar:',
        steps: [
          'Adres çubuğunun solundaki kilit / site ayarları simgesine tıklayın.',
          'Konum iznini "İzin Ver" olarak güncelleyin.',
          'Aşağıdaki "Tekrar İzin Dene" düğmesine dokunun veya yaklaşık ağ konumuyla devam edin.',
        ],
        showStandaloneLink: false,
      };
  }
}

export function LocationPermissionSheet({
  isOpen,
  geoState,
  locating,
  locatingIp,
  ipError,
  onClose,
  onRetryGps,
  onUseApproximateIp,
  onOpenSearch,
}: LocationPermissionSheetProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const browserKind = detectDeviceBrowserKind();
  const embedded = isEmbeddedIframe();
  const guide = getGuideContent(browserKind, geoState, embedded);
  const topUrl = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="location-permission-sheet-title"
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/45 backdrop-blur-xs md:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-sheet-enter flex w-full max-w-lg max-h-[90vh] flex-col overflow-hidden rounded-t-[var(--radius-sheet)] md:rounded-[var(--radius-sheet)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] text-[var(--ink-umber)] almanac-card-shadow pb-safe">
        <div
          aria-hidden="true"
          className="mx-auto mt-3 mb-1 h-1.5 w-10 shrink-0 rounded-full bg-[var(--rule-pencil)] md:hidden"
        />

        <div className="flex items-start justify-between gap-3 border-b border-[var(--rule-pencil)]/80 px-5 py-3.5 sm:px-6">
          <div className="min-w-0">
            <h2
              id="location-permission-sheet-title"
              className="font-editorial text-xl font-medium text-balance"
            >
              {guide.title}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink-walnut)]">
              {guide.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Konum rehberini kapat"
            className="btn-almanac-icon"
          >
            <ClosePenIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-4">
          <ol className="space-y-2.5 text-sm leading-relaxed text-[var(--ink-umber)] list-decimal list-inside">
            {guide.steps.map((step, index) => (
              <li key={index} className="text-[var(--ink-walnut)]">
                <span className="text-[var(--ink-umber)]">{step}</span>
              </li>
            ))}
          </ol>

          <p className="rounded-[var(--radius-control)] border border-[var(--rule-pencil)]/80 bg-[var(--paper-wash)]/70 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--ink-walnut)]">
            İzin açıldığında uygulama pencere odağına döndüğünüz anda konum iznini otomatik
            denetler ve gerçek GPS verisiyle Open-Meteo tahminini günceller.
          </p>

          {ipError && (
            <p className="text-xs font-medium text-[var(--ink-accent)]">{ipError}</p>
          )}
        </div>

        <div className="border-t border-[var(--rule-pencil)]/80 px-5 py-4 sm:px-6 flex flex-col gap-2">
          {guide.showStandaloneLink && (
            <a
              href={topUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-almanac-primary w-full"
            >
              <LocatePenIcon className="h-4 w-4 text-[var(--ink-sky)]" />
              <span>Doğrudan Tarayıcı Sekmesinde Aç</span>
            </a>
          )}

          <button
            type="button"
            onClick={onRetryGps}
            disabled={locating}
            className={guide.showStandaloneLink ? 'btn-almanac-secondary w-full' : 'btn-almanac-primary w-full'}
          >
            <LocatePenIcon className="h-4 w-4 text-[var(--ink-sky)]" />
            <span>{locating ? 'GPS Konumu Deneniyor…' : 'Tekrar İzin Dene (GPS Başlat)'}</span>
          </button>

          <button
            type="button"
            onClick={onUseApproximateIp}
            disabled={locatingIp || locating}
            className="btn-almanac-secondary w-full"
          >
            <PinPenIcon className="h-4 w-4 text-[var(--ink-accent)]" />
            <span>
              {locatingIp
                ? 'Yaklaşık Ağ Konumu Alınıyor…'
                : 'Yaklaşık Ağ Konumuyla Devam Et'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSearch();
            }}
            className="btn-almanac-ghost w-full text-[var(--ink-walnut)]"
          >
            <SearchPenIcon className="h-4 w-4" />
            <span>Manuel Şehir Ara</span>
          </button>
        </div>
      </div>
    </div>
  );
}
