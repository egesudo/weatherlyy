import { useEffect, useState } from 'react';
import {
  clearDiagnosticLog,
  getDiagnosticLogSnapshot,
  isEmbeddedIframe,
  isSecureLocationContext,
  subscribeDiagnosticLog,
} from '../services/geolocationService';
import { formatUpdatedTime } from '../services/weatherApi';
import {
  DiagnosticLogEntry,
  GeolocationStatusState,
  ValidatedGpsFix,
  WeatherBundle,
} from '../types/weather';

interface DiagnosticLogDrawerProps {
  geoState: GeolocationStatusState;
  gpsFix: ValidatedGpsFix | null;
  watchingGps: boolean;
  weather: WeatherBundle | null;
  isStale: boolean;
  onOpenIconDebug?: () => void;
}

export function DiagnosticLogDrawer({
  geoState,
  gpsFix,
  watchingGps,
  weather,
  isStale,
  onOpenIconDebug,
}: DiagnosticLogDrawerProps) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<DiagnosticLogEntry[]>(() =>
    getDiagnosticLogSnapshot()
  );

  useEffect(() => {
    return subscribeDiagnosticLog(() => {
      setEntries(getDiagnosticLogSnapshot());
    });
  }, []);

  const secure = isSecureLocationContext();
  const embedded = isEmbeddedIframe();

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="btn-almanac-ghost px-0 text-xs text-[var(--ink-pencil)] hover:bg-transparent hover:text-[var(--ink-umber)]"
        >
          <span className="underline decoration-[var(--rule-pencil)] underline-offset-4">
            {open ? 'Geliştirici tanılama günlüğünü gizle' : 'Geliştirici tanılama günlüğü'}
          </span>
          <span className="tabular-nums text-[var(--ink-pencil)]">({entries.length})</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {open && onOpenIconDebug && (
            <button
              type="button"
              onClick={onOpenIconDebug}
              className="btn-almanac-ghost text-xs underline decoration-[var(--rule-pencil)] underline-offset-4"
            >
              Simge &amp; renk ızgarasını aç (?debug=icons)
            </button>
          )}
          {open && entries.length > 0 && (
            <button
              type="button"
              onClick={clearDiagnosticLog}
              className="btn-almanac-ghost text-xs text-[var(--ink-pencil)] hover:text-[var(--ink-accent)]"
            >
              Günlüğü temizle
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="mt-2 rounded-[var(--radius-card)] border border-[var(--rule-pencil)]/80 bg-[var(--paper-wash)]/75 p-4 text-xs text-[var(--ink-walnut)]">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pb-3 border-b border-[var(--rule-pencil)]/70">
            <div>
              <span className="block text-[var(--ink-pencil)]">İzin ve Ortam Durumu</span>
              <span className="font-mono text-[var(--ink-umber)]">{geoState}</span>
              <span className="block text-[var(--ink-pencil)]">
                HTTPS/Localhost: {secure ? 'evet' : 'hayır'} · iframe: {embedded ? 'evet' : 'hayır'}
              </span>
            </div>
            <div>
              <span className="block text-[var(--ink-pencil)]">GPS Koordinatı &amp; İzleme</span>
              <span className="font-mono tabular-nums text-[var(--ink-umber)]">
                {gpsFix
                  ? `${gpsFix.latitude.toFixed(2)}, ${gpsFix.longitude.toFixed(2)} (±${gpsFix.accuracyMeters} m)`
                  : 'Aktif GPS verisi yok'}
              </span>
              <span className="block text-[var(--ink-pencil)]">
                watchPosition: {watchingGps ? 'aktif' : 'kapalı'}
                {gpsFix ? ` · GPS saati ${formatUpdatedTime(gpsFix.timestampMs)}` : ''}
              </span>
            </div>
            <div>
              <span className="block text-[var(--ink-pencil)]">Open-Meteo Doğrulama</span>
              <span className="font-mono tabular-nums text-[var(--ink-umber)]">
                {weather
                  ? `İstenen ${weather.requestedLatitude.toFixed(2)},${weather.requestedLongitude.toFixed(2)} → Sağlayıcı ${weather.providerLatitude.toFixed(2)},${weather.providerLongitude.toFixed(2)}`
                  : 'Veri yok'}
              </span>
              <span className="block text-[var(--ink-pencil)]">
                {weather ? `${weather.source} · ${weather.timezone} · ${isStale ? 'güncel değil' : 'güncel'}` : ''}
              </span>
            </div>
          </div>

          <ul className="mt-3 max-h-48 overflow-y-auto space-y-1.5 font-mono text-[11px]">
            {entries.length === 0 ? (
              <li className="text-[var(--ink-pencil)]">Henüz olay kaydı yok.</li>
            ) : (
              entries.map((item) => (
                <li key={item.id} className="leading-snug">
                  <span className="text-[var(--ink-pencil)] tabular-nums">
                    [{formatUpdatedTime(item.timestampMs)}]
                  </span>{' '}
                  <span
                    className={
                      item.level === 'error'
                        ? 'text-[var(--ink-accent)]'
                        : item.level === 'warn'
                          ? 'text-[var(--ink-walnut)]'
                          : 'text-[var(--ink-sky)]'
                    }
                  >
                    [{item.category}]
                  </span>{' '}
                  <span className="text-[var(--ink-umber)]">{item.message}</span>
                  {item.details && (
                    <span className="text-[var(--ink-pencil)]"> — {item.details}</span>
                  )}
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
