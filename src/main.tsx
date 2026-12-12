import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { logDiagnostic } from './services/geolocationService';
import { safeRun } from './utils/safeRun';

let globalHandlersInstalled = false;

function installGlobalErrorHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (event) => {
    safeRun(() => {
      const details = [
        event.message,
        event.filename ? `${event.filename}:${event.lineno}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      logDiagnostic(
        'runtime',
        'error',
        'Beklenmeyen çalışma zamanı hatası günlüğe alındı.',
        details || undefined
      );
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    safeRun(() => {
      const reason = event.reason;
      const details =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : undefined;
      logDiagnostic(
        'runtime',
        'error',
        'Tamamlanamayan arka plan işlemi günlüğe alındı.',
        details
      );
    });
  });
}

installGlobalErrorHandlers();

createRoot(document.getElementById('root')!).render(<App />);
