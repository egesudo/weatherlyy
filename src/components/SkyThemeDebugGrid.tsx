import { useEffect, useMemo } from 'react';
import { resolveSkyTheme, wcagContrastRatio } from '../services/skyThemeService';
import { SceneState, TimeOfDayTone } from '../types/weather';
import { resolveScenePalette } from '../watercolor/oklab';
import {
  ALL_WATERCOLOR_CONDITIONS,
  WatercolorCondition,
} from '../watercolor/watercolorTypes';

const DEBUG_ELEVATIONS: Array<{ elev: number; label: string }> = [
  { elev: -0.45, label: 'Gece (-0.45)' },
  { elev: -0.10, label: 'Geç Alacakaranlık (-0.10)' },
  { elev: 0.02, label: 'Ufuk / Kayısı (0.02)' },
  { elev: 0.14, label: 'Altın Saat (+0.14)' },
  { elev: 0.45, label: 'Gündüz (+0.45)' },
];

const CONDITION_TITLES: Record<WatercolorCondition, string> = {
  clear: 'Açık',
  mainlyClear: 'Az Bulutlu',
  partlyCloudy: 'Parçalı Bulutlu',
  cloudy: 'Çok Bulutlu',
  overcast: 'Kapalı',
  fog: 'Sisli',
  drizzle: 'Çisenti',
  lightRain: 'Hafif Yağmur',
  heavyRain: 'Şiddetli Yağmur',
  snow: 'Kar',
  snowShowers: 'Kar Sağanağı',
  thunderstorms: 'Fırtına',
  windy: 'Rüzgarlı',
  sunrise: 'Gün Doğumu',
  sunset: 'Gün Batımı',
};

function toneForElevation(elev: number): TimeOfDayTone {
  if (elev <= -0.14) return 'night';
  if (elev <= 0.08) return 'twilight';
  return 'day';
}

function makeDebugScene(elev: number, condition: WatercolorCondition): SceneState {
  const isRain =
    condition === 'drizzle' ||
    condition === 'lightRain' ||
    condition === 'heavyRain';
  const isSnow = condition === 'snow' || condition === 'snowShowers';
  const isStorm = condition === 'thunderstorms';
  return {
    cloud: condition === 'clear' || condition === 'sunrise' || condition === 'sunset' ? 0.05 : 0.6,
    precipIntensity: isStorm ? 0.9 : isRain || isSnow ? 0.5 : 0,
    precipType: isStorm ? 'storm' : isSnow ? 'snow' : isRain ? 'rain' : 'none',
    isDay: elev >= -0.02,
    sunElevation: elev,
    moonPhase: 0.25,
    moonIlluminationPct: 50,
    wind: condition === 'windy' ? 32 : 10,
    tempTint: 'mild',
    paperTone: toneForElevation(elev),
    weatherCode: 1,
  };
}

interface SkyThemeDebugGridProps {
  onExit?: () => void;
}

export function SkyThemeDebugGrid({ onExit }: SkyThemeDebugGridProps) {
  useEffect(() => {
    document.documentElement.dataset.paperTheme = 'cream';
    document.documentElement.dataset.paperTone = 'day';
  }, []);

  const matrix = useMemo(() => {
    let totalCells = 0;
    let passingCells = 0;

    const rows = ALL_WATERCOLOR_CONDITIONS.map((condition) => {
      const cells = DEBUG_ELEVATIONS.map((step) => {
        totalCells += 1;
        const scene = makeDebugScene(step.elev, condition);
        const theme = resolveSkyTheme(scene, condition);
        const hero = resolveScenePalette(step.elev, step.elev >= -0.02, condition);
        const bg = theme.vars['--paper-ivory'];
        const ratios = {
          umber: wcagContrastRatio(theme.vars['--ink-umber'], bg),
          walnut: wcagContrastRatio(theme.vars['--ink-walnut'], bg),
          pencil: wcagContrastRatio(theme.vars['--ink-pencil'], bg),
          accent: wcagContrastRatio(theme.vars['--ink-accent'], bg),
          sky: wcagContrastRatio(theme.vars['--ink-sky'], bg),
          rule: wcagContrastRatio(theme.vars['--rule-pencil'], bg),
        };
        const passes =
          ratios.umber >= 4.5 &&
          ratios.walnut >= 4.5 &&
          ratios.pencil >= 4.5 &&
          ratios.accent >= 4.5 &&
          ratios.sky >= 4.5 &&
          ratios.rule >= 3.0;
        if (passes) passingCells += 1;

        return {
          elev: step.elev,
          label: step.label,
          theme,
          hero,
          ratios,
          passes,
        };
      });

      return { condition, cells };
    });

    return { rows, totalCells, passingCells };
  }, []);

  const handleExit = () => {
    if (onExit) {
      onExit();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('debug');
    window.history.replaceState({}, '', url.toString());
    window.location.reload();
  };

  return (
    <div className="min-h-screen bg-[var(--paper-ivory)] text-[var(--ink-umber)] sky-surface-transition">
      <div className="mx-auto max-w-[90rem] px-4 sm:px-6 py-8 space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--rule-pencil)] pb-5">
          <div>
            <h1 className="font-editorial text-2xl sm:text-3xl font-medium text-balance">
              SkyTheme OKLab Matrisi &amp; WCAG Kontrast Kontrolü (?debug=sky)
            </h1>
            <p className="mt-1.5 text-xs text-[var(--ink-walnut)] tabular-nums">
              15 hava koşulu × 5 güneş yüksekliği · AA Geçiş:{' '}
              <strong>
                {matrix.passingCells} / {matrix.totalCells}
              </strong>{' '}
              hücre doğrulandı (mürekkepler ≥ 4.5:1, çizgi ≥ 3.0:1)
            </p>
          </div>

          <button
            type="button"
            onClick={handleExit}
            className="btn-almanac-secondary"
          >
            Uygulamaya dön
          </button>
        </header>

        <div className="space-y-6">
          {matrix.rows.map(({ condition, cells }) => (
            <section
              key={condition}
              aria-label={CONDITION_TITLES[condition]}
              className="border-b border-[var(--rule-pencil)]/60 pb-6 space-y-3"
            >
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-editorial text-lg font-medium text-[var(--ink-umber)]">
                  {CONDITION_TITLES[condition]}{' '}
                  <span className="font-mono text-xs text-[var(--ink-pencil)]">({condition})</span>
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {cells.map(({ elev, label, theme, hero, ratios, passes }) => {
                  const v = theme.vars;
                  const pageSwatches = [
                    { name: 'ivory', color: v['--paper-ivory'] },
                    { name: 'wash', color: v['--paper-wash'] },
                    { name: 'parchment', color: v['--paper-parchment'] },
                    { name: 'umber', color: v['--ink-umber'] },
                    { name: 'walnut', color: v['--ink-walnut'] },
                    { name: 'pencil', color: v['--ink-pencil'] },
                    { name: 'accent', color: v['--ink-accent'] },
                    { name: 'sky', color: v['--ink-sky'] },
                    { name: 'rule', color: v['--rule-pencil'] },
                  ];
                  const heroSwatches = [
                    { name: 'skyTop', color: hero.skyTop },
                    { name: 'skyMid', color: hero.skyMid },
                    { name: 'skyHorizon', color: hero.skyHorizon },
                    { name: 'horizonWarm', color: hero.horizonWarm },
                    { name: 'cloudFill', color: hero.cloudFill },
                    { name: 'farHill', color: hero.farHill },
                    { name: 'nearHill', color: hero.nearHill },
                    { name: 'trees', color: hero.trees },
                  ];

                  return (
                    <article
                      key={`${condition}-${elev}`}
                      className="rounded-xl p-3 space-y-2.5 border"
                      style={{
                        backgroundColor: v['--paper-ivory'],
                        color: v['--ink-umber'],
                        borderColor: v['--rule-pencil'],
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium" style={{ color: v['--ink-walnut'] }}>
                          {label}
                        </span>
                        <span
                          className="font-mono px-1.5 py-0.5 rounded text-[10px]"
                          style={{
                            backgroundColor: v['--paper-wash'],
                            color: passes ? v['--ink-sky'] : v['--ink-accent'],
                          }}
                        >
                          {passes ? 'AA OK' : 'FAIL'}
                        </span>
                      </div>

                      {/* Mini editorial preview */}
                      <div
                        className="rounded-lg p-2 space-y-1 border"
                        style={{
                          backgroundColor: v['--paper-wash'],
                          borderColor: v['--rule-pencil'],
                        }}
                      >
                        <div className="flex items-baseline justify-between">
                          <span
                            className="font-editorial text-sm font-medium"
                            style={{ color: v['--ink-umber'] }}
                          >
                            18° · {CONDITION_TITLES[condition]}
                          </span>
                          <span className="text-[11px] font-medium" style={{ color: v['--ink-accent'] }}>
                            Uyarı
                          </span>
                        </div>
                        <p className="text-[11px]" style={{ color: v['--ink-walnut'] }}>
                          İkincil metin ·{' '}
                          <span style={{ color: v['--ink-pencil'] }}>kurşun not</span> ·{' '}
                          <span style={{ color: v['--ink-sky'] }}>gök vurgu</span>
                        </p>
                      </div>

                      {/* Page token swatches */}
                      <div className="space-y-1">
                        <div className="text-[10px]" style={{ color: v['--ink-pencil'] }}>
                          Sayfa Tokenları
                        </div>
                        <div className="flex items-center gap-1">
                          {pageSwatches.map((s) => (
                            <span
                              key={s.name}
                              title={`${s.name}: ${s.color}`}
                              className="h-3.5 flex-1 rounded-xs border border-black/15"
                              style={{ backgroundColor: s.color }}
                            />
                          ))}
                        </div>
                      </div>

                      {/* Hero watercolor palette swatches */}
                      <div className="space-y-1">
                        <div className="text-[10px]" style={{ color: v['--ink-pencil'] }}>
                          Hero Paleti
                        </div>
                        <div className="flex items-center gap-1">
                          {heroSwatches.map((s) => (
                            <span
                              key={s.name}
                              title={`${s.name}: ${s.color}`}
                              className="h-3.5 flex-1 rounded-xs border border-black/15"
                              style={{ backgroundColor: s.color }}
                            />
                          ))}
                        </div>
                      </div>

                      {/* Contrast ratios */}
                      <div
                        className="grid grid-cols-3 gap-x-2 gap-y-0.5 pt-1 border-t text-[10px] font-mono tabular-nums"
                        style={{ borderColor: v['--rule-pencil'], color: v['--ink-walnut'] }}
                      >
                        <span>u:{ratios.umber.toFixed(1)}</span>
                        <span>w:{ratios.walnut.toFixed(1)}</span>
                        <span>p:{ratios.pencil.toFixed(1)}</span>
                        <span>a:{ratios.accent.toFixed(1)}</span>
                        <span>s:{ratios.sky.toFixed(1)}</span>
                        <span>r:{ratios.rule.toFixed(1)}</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
