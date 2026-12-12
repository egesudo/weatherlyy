import { useCallback, useEffect, useState } from 'react';

interface A11yFinding {
  label: string;
  issue: 'small-target' | 'missing-name';
  detail: string;
}

const INTERACTIVE_SELECTOR =
  'button, a[href], input, select, textarea, [role="slider"], [role="button"], [tabindex]:not([tabindex="-1"])';

function resolveAccessibleName(el: HTMLElement): string {
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel;

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
      .filter(Boolean)
      .join(' ');
    if (text) return text;
  }

  const title = el.getAttribute('title')?.trim();
  if (title) return title;

  if (el instanceof HTMLInputElement && el.placeholder) {
    return el.placeholder.trim();
  }

  const textContent = el.textContent?.trim();
  if (textContent) return textContent;

  const imgAlt = el.querySelector('img[alt], canvas[aria-label]')?.getAttribute('aria-label')?.trim();
  if (imgAlt) return imgAlt;

  return '';
}

export function A11yAuditOverlay() {
  const [findings, setFindings] = useState<A11yFinding[]>([]);
  const [scannedCount, setScannedCount] = useState(0);
  const [collapsed, setCollapsed] = useState(false);

  const runScan = useCallback(() => {
    if (typeof document === 'undefined') return;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR));
    const nextFindings: A11yFinding[] = [];
    let visibleCount = 0;

    for (const el of nodes) {
      if (el.closest('[data-dev-a11y-overlay="true"]')) continue;
      if (el.getAttribute('aria-hidden') === 'true') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      visibleCount += 1;
      el.style.removeProperty('outline');

      const name = resolveAccessibleName(el);
      const tag = el.tagName.toLowerCase();
      const shortLabel = name
        ? `${tag} "${name.slice(0, 28)}"`
        : `${tag}.${el.className?.toString().slice(0, 24) || 'unnamed'}`;

      if (!name) {
        el.style.outline = '2px dashed #C44536';
        nextFindings.push({
          label: shortLabel,
          issue: 'missing-name',
          detail: 'Erişilebilir ad yok',
        });
      }

      if (rect.width < 43.5 || rect.height < 43.5) {
        el.style.outline = '2px dashed #C44536';
        nextFindings.push({
          label: shortLabel,
          issue: 'small-target',
          detail: `${Math.round(rect.width)}×${Math.round(rect.height)} px (<44)`,
        });
      }
    }

    setScannedCount(visibleCount);
    setFindings(nextFindings);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(runScan, 350);
    return () => {
      window.clearTimeout(timer);
      if (typeof document !== 'undefined') {
        for (const el of document.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)) {
          if (el.style.outline.includes('dashed')) {
            el.style.removeProperty('outline');
          }
        }
      }
    };
  }, [runScan]);

  return (
    <aside
      data-dev-a11y-overlay="true"
      aria-label="Geliştirici erişilebilirlik denetimi"
      className="fixed bottom-16 left-3 md:bottom-3 z-50 max-w-xs rounded-[var(--radius-control)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)]/95 p-2.5 font-mono text-[11px] leading-snug text-[var(--ink-umber)] shadow-sm backdrop-blur-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[var(--ink-sky)]">
          A11Y AUDIT ({scannedCount}) · {findings.length} bulgu
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={runScan}
            className="rounded border border-[var(--rule-pencil)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--paper-wash)] cursor-pointer"
          >
            Tara
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="rounded border border-[var(--rule-pencil)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--paper-wash)] cursor-pointer"
          >
            {collapsed ? 'Aç' : 'Gizle'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <ul className="mt-1.5 max-h-40 overflow-y-auto space-y-1">
          {findings.length === 0 ? (
            <li className="text-[var(--ink-walnut)]">
              Tüm görünür hedefler ≥44px ve adlandırılmış.
            </li>
          ) : (
            findings.map((f, idx) => (
              <li key={`${f.label}-${f.issue}-${idx}`} className="text-[var(--ink-accent)]">
                {f.label}: {f.detail}
              </li>
            ))
          )}
        </ul>
      )}
    </aside>
  );
}
