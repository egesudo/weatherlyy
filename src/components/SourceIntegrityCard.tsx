import { memo } from 'react';
import { TemperatureUnit, WeatherVerificationReport } from '../types/weather';
import { RefreshPenIcon } from './WatercolorWeatherGlyph';

interface SourceIntegrityCardProps {
  report: WeatherVerificationReport | null;
  unit: TemperatureUnit;
  verifying: boolean;
  onOpenInspector: () => void;
  onReverify: () => void;
}

export const SourceIntegrityCard = memo(function SourceIntegrityCard({
  report,
  unit,
  verifying,
  onOpenInspector,
  onReverify,
}: SourceIntegrityCardProps) {
  if (!report) return null;

  const isWarning = report.verdict === 'warning' || report.verdict === 'stale';
  const accentText =
    report.verdict === 'verified'
      ? 'text-[var(--ink-sky)]'
      : isWarning
        ? 'text-[var(--ink-accent)]'
        : 'text-[var(--ink-walnut)]';

  const statusTag =
    report.verdict === 'verified'
      ? 'Doğrulandı'
      : report.verdict === 'stale'
        ? 'Bayat / Çevrimdışı'
        : report.verdict === 'warning'
          ? 'Uyarı'
          : 'Denetleniyor';

  const okModels = report.models.filter((m) => m.status === 'ok');
  const spreadText =
    report.tempSpreadC !== null
      ? `ΔT ${
          unit === 'F'
            ? `${(report.tempSpreadC * 1.8).toFixed(1)}°F`
            : `${report.tempSpreadC.toFixed(1)}°C`
        }`
      : null;

  return (
    <div
      aria-label="Veri kaynağı ve çapraz model doğrulama özeti"
      className="mt-6 pt-5 border-t border-[var(--rule-pencil)]/70"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-xs">
            <span className="font-medium text-[var(--ink-umber)]">
              Veri Bütünlüğü ve Doğrulama
            </span>
            <span aria-hidden="true" className="text-[var(--ink-pencil)]">·</span>
            <span className={`font-medium ${accentText}`}>
              {statusTag}: {report.verdictLabel}
            </span>
          </div>

          <p className="text-xs tabular-nums text-[var(--ink-walnut)] leading-relaxed">
            <span>{okModels.map((m) => m.modelLabel.split(' ')[0]).join(' · ') || 'Open-Meteo'}</span>
            <span aria-hidden="true" className="mx-1.5 text-[var(--ink-pencil)]">·</span>
            <span>Izgara farkı {report.gridOffsetKm.toFixed(1)} km</span>
            {report.primaryLatencyMs !== null && (
              <>
                <span aria-hidden="true" className="mx-1.5 text-[var(--ink-pencil)]">·</span>
                <span>{report.primaryLatencyMs} ms</span>
              </>
            )}
            {spreadText && (
              <>
                <span aria-hidden="true" className="mx-1.5 text-[var(--ink-pencil)]">·</span>
                <span>Modeller arası fark {spreadText}</span>
              </>
            )}
          </p>

          {report.discrepancies.length > 0 && (
            <div className="mt-2 rounded-[var(--radius-control)] border border-[var(--rule-pencil)] bg-[var(--paper-wash)]/75 px-3.5 py-2.5 text-xs text-[var(--ink-umber)]">
              <p className="font-medium text-[var(--ink-accent)]">
                {report.discrepancies[0].title}
              </p>
              <p className="mt-0.5 text-[var(--ink-walnut)]">
                {report.discrepancies[0].detail}
                {report.discrepancies.length > 1
                  ? ` (+${report.discrepancies.length - 1} ek bulgu)`
                  : ''}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenInspector}
            className="btn-almanac-secondary"
          >
            Doğrulama Raporunu İncele
          </button>
          <button
            type="button"
            onClick={onReverify}
            disabled={verifying}
            className="btn-almanac-ghost underline decoration-[var(--rule-pencil)] underline-offset-4"
          >
            <RefreshPenIcon spinning={verifying} className="h-3.5 w-3.5" />
            <span>{verifying ? 'Doğrulanıyor…' : 'Yeniden Doğrula'}</span>
          </button>
        </div>
      </div>
    </div>
  );
});
