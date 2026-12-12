import { useEffect } from 'react';
import { convertTemp, formatSpeed, formatUpdatedTime } from '../services/weatherApi';
import {
  SavedPlace,
  TemperatureUnit,
  WeatherBundle,
  WeatherVerificationReport,
} from '../types/weather';
import { ClosePenIcon, RefreshPenIcon } from './WatercolorWeatherGlyph';

interface VerificationInspectorModalProps {
  isOpen: boolean;
  place: SavedPlace | null;
  weather: WeatherBundle | null;
  report: WeatherVerificationReport | null;
  unit: TemperatureUnit;
  verifying: boolean;
  onClose: () => void;
  onReverify: () => void;
}

function geoStateTurkish(state: string): string {
  switch (state) {
    case 'granted':
      return 'İzin verildi (Gerçek GPS)';
    case 'denied':
      return 'Reddedildi';
    case 'timeout':
      return 'GPS zaman aşımı';
    case 'unavailable':
      return 'Konum alınamadı';
    case 'unsupported':
      return 'Tarayıcı desteklemiyor';
    case 'insecure_context':
      return 'Güvenli bağlam yok';
    case 'embedded_blocked':
      return 'Gömülü çerçeve engeli';
    default:
      return 'Henüz istenmedi';
  }
}

export function VerificationInspectorModal({
  isOpen,
  place,
  weather,
  report,
  unit,
  verifying,
  onClose,
  onReverify,
}: VerificationInspectorModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !report || !weather || !place) return null;

  const ttlMins = Math.ceil(report.ttlRemainingMs / 60000);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="verification-modal-title"
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/45 backdrop-blur-xs md:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-sheet-enter flex w-full max-w-3xl max-h-[90vh] md:max-h-[84vh] flex-col overflow-hidden rounded-t-[var(--radius-sheet)] md:rounded-[var(--radius-sheet)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] text-[var(--ink-umber)] almanac-card-shadow pb-safe">
        <div
          aria-hidden="true"
          className="mx-auto mt-3 mb-1 h-1.5 w-10 shrink-0 rounded-full bg-[var(--rule-pencil)] md:hidden"
        />

        {/* Sheet / Modal Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--rule-pencil)] px-5 py-3.5 sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <h2
              id="verification-modal-title"
              className="font-editorial text-xl sm:text-2xl font-medium text-balance"
            >
              Veri Doğrulama ve Aktarım Merkezi
            </h2>
            <p className="mt-1 text-xs tabular-nums text-[var(--ink-walnut)]">
              {place.name} · İstenen {weather.requestedLatitude.toFixed(2)},{' '}
              {weather.requestedLongitude.toFixed(2)} · Model ızgarası{' '}
              {weather.providerLatitude.toFixed(2)}, {weather.providerLongitude.toFixed(2)} ·{' '}
              {report.verdictLabel}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onReverify}
              disabled={verifying}
              className="btn-almanac-secondary text-xs text-[var(--ink-sky)]"
            >
              <RefreshPenIcon spinning={verifying} className="h-3.5 w-3.5" />
              <span>{verifying ? 'Doğrulanıyor…' : 'Yeniden Doğrula'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Doğrulama penceresini kapat"
              className="btn-almanac-icon"
            >
              <ClosePenIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6 space-y-6">
          {/* Active Discrepancies / Anomalies */}
          {report.discrepancies.length > 0 && (
            <section aria-label="Saptanan uyuşmazlıklar" className="space-y-2">
              <h3 className="text-xs font-medium text-[var(--ink-accent)]">
                Saptanan Sapma ve Uyarılar ({report.discrepancies.length})
              </h3>
              <div className="space-y-2">
                {report.discrepancies.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-[var(--radius-control)] border border-[var(--rule-pencil)] bg-[var(--paper-wash)]/80 px-3.5 py-2.5 text-xs"
                  >
                    <p className="font-medium text-[var(--ink-umber)]">{item.title}</p>
                    <p className="mt-0.5 text-[var(--ink-walnut)]">{item.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Stage 1 & 2: GPS Lock + Transfer Freshness */}
          <section
            aria-label="Konum ve aktarım hattı"
            className="grid grid-cols-1 sm:grid-cols-2 gap-5 border-b border-[var(--rule-pencil)]/70 pb-5 text-xs"
          >
            <div className="space-y-1.5">
              <h3 className="font-medium text-[var(--ink-umber)]">
                1. Konum ve GPS Doğrulaması
              </h3>
              <p className="text-[var(--ink-walnut)]">
                İzin durumu: {geoStateTurkish(report.gpsSummary.geoState)}
              </p>
              <p className="tabular-nums text-[var(--ink-walnut)]">
                Hassasiyet:{' '}
                {report.gpsSummary.accuracyMeters !== null
                  ? `±${report.gpsSummary.accuracyMeters} m (Gerçek GPS)`
                  : report.gpsSummary.locationSource === 'ip'
                    ? 'Ağ / IP Konumu (Yaklaşık)'
                    : 'Şehir / arama koordinatı'}
                {' · '}Kaynak: {report.gpsSummary.reverseGeocodeSource}
              </p>
              <p className="text-[var(--ink-pencil)]">
                Güvenli bağlam: {report.gpsSummary.isSecureContext ? 'Evet (HTTPS)' : 'Hayır'} ·
                Canlı takip: {report.gpsSummary.watchingGps ? 'Açık' : 'Kapalı'}
              </p>
            </div>

            <div className="space-y-1.5">
              <h3 className="font-medium text-[var(--ink-umber)]">
                2. Aktarım ve Tazelik Bütünlüğü
              </h3>
              <p className="tabular-nums text-[var(--ink-walnut)]">
                Son alma: {formatUpdatedTime(weather.fetchedAt)} · Kalan TTL:{' '}
                {report.ttlRemainingMs > 0 ? `${ttlMins} dk` : 'Süresi doldu'}
              </p>
              <p className="tabular-nums text-[var(--ink-walnut)]">
                Birincil yanıt: {report.primaryLatencyMs ? `${report.primaryLatencyMs} ms` : 'Önbellek'} ·
                Izgara mesafesi: {report.gridOffsetKm.toFixed(1)} km
              </p>
              <p className="text-[var(--ink-pencil)]">
                Saat dilimi: {weather.timezone} · Rakım:{' '}
                {weather.elevation !== null ? `${Math.round(weather.elevation)} m` : '—'}
              </p>
            </div>
          </section>

          {/* Stage 3: Cross-Model Comparison Table */}
          <section aria-label="Çoklu model çapraz kontrol tablosu" className="space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-xs font-medium text-[var(--ink-umber)]">
                3. Çoklu Model Çapraz Kontrolü (Open-Meteo · ECMWF IFS · DWD ICON)
              </h3>
              {report.tempSpreadC !== null && (
                <span className="text-xs tabular-nums text-[var(--ink-walnut)]">
                  Yayılım: ΔT{' '}
                  {unit === 'F'
                    ? `${(report.tempSpreadC * 1.8).toFixed(1)}°F`
                    : `${report.tempSpreadC.toFixed(1)}°C`}
                  {report.windSpreadKmh !== null
                    ? ` · ΔRüzgar ${report.windSpreadKmh.toFixed(0)} km/sa`
                    : ''}
                </span>
              )}
            </div>

            <div className="overflow-x-auto border border-[var(--rule-pencil)]/80 rounded-[var(--radius-card)]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--rule-pencil)]/70 bg-[var(--paper-wash)]/65 text-[var(--ink-pencil)]">
                    <th className="py-2.5 px-3 font-medium">Model / Sağlayıcı</th>
                    <th className="py-2.5 px-3 font-medium">Durum</th>
                    <th className="py-2.5 px-3 font-medium text-right">Sıcaklık</th>
                    <th className="py-2.5 px-3 font-medium text-right">Rüzgar</th>
                    <th className="py-2.5 px-3 font-medium text-right">Bulut</th>
                    <th className="py-2.5 px-3 font-medium text-right">Basınç</th>
                    <th className="py-2.5 px-3 font-medium text-right">Gecikme</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rule-pencil)]/50">
                  {report.models.map((m) => (
                    <tr key={m.modelId}>
                      <td className="py-2.5 px-3">
                        <span className="block font-medium text-[var(--ink-umber)]">
                          {m.modelLabel}
                        </span>
                        <span className="block text-[11px] text-[var(--ink-pencil)]">
                          {m.errorReason ? m.errorReason : m.authority}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={
                            m.status === 'ok'
                              ? 'text-[var(--ink-sky)] font-medium'
                              : 'text-[var(--ink-accent)] font-medium'
                          }
                        >
                          {m.status === 'ok'
                            ? 'Doğrulandı'
                            : m.status === 'offline'
                              ? 'Çevrimdışı'
                              : m.status === 'partial'
                                ? 'Kısmi'
                                : 'Hata'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--ink-umber)]">
                        {m.temperatureC !== null ? `${convertTemp(m.temperatureC, unit)}°${unit}` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--ink-walnut)]">
                        {m.windSpeedKmh !== null ? formatSpeed(m.windSpeedKmh, unit) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--ink-walnut)]">
                        {m.cloudCoverPct !== null ? `%${Math.round(m.cloudCoverPct)}` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--ink-walnut)]">
                        {m.pressureHpa !== null ? `${Math.round(m.pressureHpa)} hPa` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--ink-pencil)]">
                        {m.latencyMs !== null ? `${m.latencyMs} ms` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Stage 4: Physical & Temporal Invariants */}
          <section aria-label="Fiziksel ve zamansal değişmez denetimleri" className="space-y-2.5">
            <h3 className="text-xs font-medium text-[var(--ink-umber)]">
              4. Fiziksel ve Zamansal Tutarlılık Denetimleri
            </h3>
            <div className="divide-y divide-[var(--rule-pencil)]/50 border-t border-b border-[var(--rule-pencil)]/70">
              {report.invariants.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-medium text-[var(--ink-umber)]">{inv.label}</span>
                    <span className="block text-[var(--ink-walnut)]">{inv.detail}</span>
                  </div>
                  <span
                    className={`shrink-0 font-medium whitespace-nowrap ${
                      inv.status === 'pass'
                        ? 'text-[var(--ink-sky)]'
                        : 'text-[var(--ink-accent)]'
                    }`}
                  >
                    {inv.status === 'pass'
                      ? 'Geçti'
                      : inv.status === 'warn'
                        ? 'Uyarı'
                        : 'Başarısız'}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
