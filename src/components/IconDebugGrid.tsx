import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getPaperThemeOption,
  PAPER_THEMES,
  resolveEffectiveSurfaceTone,
} from '../services/paperThemeService';
import { PaperThemeId, SceneState, TimeOfDayTone } from '../types/weather';
import { getOklabLightness, resolveScenePalette } from '../watercolor/oklab';
import {
  BorderAlphaInspection,
  inspectCanvasBorderAlpha,
  paintForecastStaticLayer,
} from '../watercolor/watercolorEngine';
import {
  ALL_WATERCOLOR_CONDITIONS,
  WatercolorCondition,
  iconCacheKey,
  quantizeMoonBucket,
  quantizeSunBucket,
} from '../watercolor/watercolorTypes';
import { PaperTextureLayer } from './PaperTextureLayer';
import { WatercolorHeroIllustration } from './WatercolorCanvasWidgets';
import { WatercolorSkyStage } from './WatercolorSkyStage';

const CONDITION_TITLES: Record<WatercolorCondition, string> = {
  clear: 'Açık / Açık Gece',
  mainlyClear: 'Az Bulutlu',
  partlyCloudy: 'Parçalı Bulutlu',
  cloudy: 'Çok Bulutlu',
  overcast: 'Kapalı',
  fog: 'Sisli',
  drizzle: 'Çisenti',
  lightRain: 'Hafif Yağmur',
  heavyRain: 'Orta / Şiddetli Yağmur',
  snow: 'Kar Yağışlı',
  snowShowers: 'Kar Sağanağı',
  thunderstorms: 'Gök Gürültülü Sağanak',
  windy: 'Rüzgarlı',
  sunrise: 'Gün Doğumu',
  sunset: 'Gün Batımı',
};

const DEBUG_SIZES = [32, 48, 96] as const;

const OKLAB_TRANSECT_STEPS: Array<{ elev: number; label: string }> = [
  { elev: -0.35, label: 'Gece' },
  { elev: -0.18, label: 'Alacakaranlık Sınırı' },
  { elev: -0.08, label: 'Geç Akşam' },
  { elev: 0.0, label: 'Kayısı Ufuk' },
  { elev: 0.08, label: 'Altın Saat' },
  { elev: 0.18, label: 'Sabah' },
  { elev: 0.35, label: 'Öğle' },
];

const MOON_PRESETS: Array<{ label: string; pct: number; phase: number }> = [
  { label: 'Yeni Ay (%1.5)', pct: 1.5, phase: 0.04 },
  { label: 'Hilal (%24)', pct: 24, phase: 0.16 },
  { label: 'İlk Dördün (%50)', pct: 50, phase: 0.25 },
  { label: 'Dolunay (%98)', pct: 98, phase: 0.49 },
];

function derivePaperToneFromElevation(elev: number): TimeOfDayTone {
  if (elev <= -0.14) return 'night';
  if (elev <= 0.08) return 'twilight';
  return 'day';
}

interface CellInspectionReport {
  cellKey: string;
  cacheKey: string;
  ok: boolean;
  checkedPixels: number;
  getImageDataCalls: number;
  maxBorderAlpha: number;
  detail: string;
}

function DebugSpriteCell({
  condition,
  isDay,
  paperTone,
  sunElevation,
  moonPhase,
  size,
  onAssertResult,
}: {
  condition: WatercolorCondition;
  isDay: boolean;
  paperTone: TimeOfDayTone;
  sunElevation: number;
  moonPhase: number;
  size: number;
  onAssertResult: (report: CellInspectionReport) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [borderStatus, setBorderStatus] = useState<BorderAlphaInspection | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const supersample = 3;
    canvas.width = size * supersample;
    canvas.height = size * supersample;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const effectiveSun = isDay
      ? Math.max(0.18, sunElevation)
      : Math.min(-0.22, sunElevation);

    ctx.save();
    ctx.scale(supersample, supersample);
    paintForecastStaticLayer(
      ctx,
      size,
      size,
      condition,
      isDay,
      paperTone,
      moonPhase,
      effectiveSun,
      size
    );
    ctx.restore();

    const cellKey = `${condition}:${isDay ? 'day' : 'night'}:${size}`;
    const cacheKey = iconCacheKey(
      condition,
      isDay,
      paperTone,
      quantizeSunBucket(effectiveSun),
      size,
      quantizeMoonBucket(moonPhase)
    );
    const inspection = inspectCanvasBorderAlpha(canvas);
    setBorderStatus(inspection);

    onAssertResult({
      cellKey,
      cacheKey,
      ok: inspection.ok,
      checkedPixels: inspection.checkedPixels,
      getImageDataCalls: inspection.getImageDataCalls,
      maxBorderAlpha: inspection.maxBorderAlpha,
      detail: inspection.firstViolation
        ? `${cellKey} (${inspection.firstViolation.x},${inspection.firstViolation.y}) α=${inspection.firstViolation.alpha}`
        : '',
    });
  }, [condition, isDay, paperTone, sunElevation, moonPhase, size, onAssertResult]);

  return (
    <div className="flex flex-col items-center gap-1">
      <canvas
        ref={ref}
        style={{ width: size, height: size }}
        aria-label={`${condition} ${isDay ? 'gündüz' : 'gece'} ${size}px`}
      />
      <span className="text-[11px] tabular-nums text-[var(--ink-pencil)]">{size}px</span>
      {borderStatus && (
        <span
          className={`text-[10px] font-mono tabular-nums ${
            borderStatus.ok ? 'text-[var(--ink-pencil)]' : 'text-[var(--ink-accent)] font-semibold'
          }`}
          title={`Tam kenarlık: ${borderStatus.checkedPixels} px, ${borderStatus.getImageDataCalls} getImageData`}
        >
          {borderStatus.ok ? `α=0 (${borderStatus.checkedPixels}px)` : `α=${borderStatus.maxBorderAlpha}`}
        </span>
      )}
    </div>
  );
}

interface IconDebugGridProps {
  onExit?: () => void;
}

export function IconDebugGrid({ onExit }: IconDebugGridProps) {
  const [paperTheme, setPaperTheme] = useState<PaperThemeId>('auto');
  const [sunElevation, setSunElevation] = useState<number>(-0.45);
  const [moonPresetIdx, setMoonPresetIdx] = useState<number>(1);
  const [cellResults, setCellResults] = useState<
    Record<string, CellInspectionReport>
  >({});

  const locationTone = useMemo(
    () => derivePaperToneFromElevation(sunElevation),
    [sunElevation]
  );
  const activeTone = useMemo(
    () => resolveEffectiveSurfaceTone(paperTheme, locationTone),
    [paperTheme, locationTone]
  );
  const activeThemeOption = getPaperThemeOption(paperTheme);
  const moonPreset = MOON_PRESETS[moonPresetIdx] ?? MOON_PRESETS[1];

  useEffect(() => {
    document.documentElement.dataset.paperTheme = paperTheme;
    document.documentElement.dataset.paperTone = activeTone;
    setCellResults({});
  }, [paperTheme, activeTone]);

  const activePalette = useMemo(
    () => resolveScenePalette(sunElevation, sunElevation >= -0.02, 'partlyCloudy'),
    [sunElevation]
  );

  const previewScene: SceneState = useMemo(
    () => ({
      cloud: 0.35,
      precipIntensity: 0,
      precipType: 'none',
      isDay: sunElevation >= -0.02,
      sunElevation,
      moonPhase: moonPreset.phase,
      moonIlluminationPct: moonPreset.pct,
      wind: 14,
      tempTint: 'mild',
      paperTone: activeTone,
      weatherCode: 2,
    }),
    [sunElevation, moonPreset, activeTone]
  );

  const handleAssertResult = useCallback(
    (report: CellInspectionReport) => {
      setCellResults((prev) => {
        const existing = prev[report.cellKey];
        if (
          existing &&
          existing.cacheKey === report.cacheKey &&
          existing.ok === report.ok &&
          existing.checkedPixels === report.checkedPixels &&
          existing.maxBorderAlpha === report.maxBorderAlpha
        ) {
          return prev;
        }
        return { ...prev, [report.cellKey]: report };
      });
    },
    []
  );

  const { passCount, failures, renderedCount, uniqueKeyCount } = useMemo(() => {
    let passed = 0;
    const failed: string[] = [];
    const uniqueKeys = new Set<string>();
    const entries = Object.values(cellResults);
    for (const entry of entries) {
      uniqueKeys.add(entry.cacheKey);
      if (entry.ok) passed += 1;
      else if (entry.detail) failed.push(entry.detail);
    }
    return {
      passCount: passed,
      failures: failed,
      renderedCount: entries.length,
      uniqueKeyCount: uniqueKeys.size,
    };
  }, [cellResults]);

  const hierarchyChecks = useMemo(() => {
    const lMoon = getOklabLightness(activePalette.moonCream);
    const lCloud = getOklabLightness(activePalette.cloudFill);
    const lHill = getOklabLightness(activePalette.farHill);
    const lSky = getOklabLightness(activePalette.skyTop);
    const lTree = getOklabLightness(activePalette.trees);
    return {
      lMoon,
      lCloud,
      lHill,
      lSky,
      lTree,
      nightOrderOk:
        activeTone !== 'night' || (lMoon > lCloud && lCloud > lHill && lHill > lSky && lSky > lTree),
    };
  }, [activePalette, activeTone]);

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
    <div className="relative min-h-screen bg-[var(--paper-ivory)] text-[var(--ink-umber)] transition-colors duration-300">
      <PaperTextureLayer paperTone={activeTone} paperTheme={paperTheme} />

      <div className="relative z-10 mx-auto max-w-6xl px-5 py-8 space-y-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--rule-pencil)] pb-5">
          <div>
            <h1 className="font-editorial text-2xl sm:text-3xl font-medium text-balance">
              Suluboya Simge &amp; OKLab Renk Geçişi Kontrolü (?debug=icons)
            </h1>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--ink-walnut)]">
              <span className="tabular-nums">
                Tam kenarlık alfa (α === 0): {passCount}/{renderedCount} geçti · {failures.length} hata
              </span>
              {failures.length > 0 && <span>({failures[0]})</span>}
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Anahtarlar: {uniqueKeyCount} benzersiz / {renderedCount} simge
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Kağıt paleti: {activeThemeOption.label} ({activeThemeOption.previewBg})
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {PAPER_THEMES.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setPaperTheme(option.id)}
                className={`min-h-[44px] inline-flex items-center gap-2 px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                  paperTheme === option.id
                    ? 'border-[var(--ink-sky)] bg-[var(--paper-parchment)] text-[var(--ink-umber)]'
                    : 'border-[var(--rule-pencil)] text-[var(--ink-walnut)] hover:text-[var(--ink-umber)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="h-3 w-3 rounded-full border border-black/15"
                  style={{ backgroundColor: option.previewBg }}
                />
                <span>{option.label}</span>
              </button>
            ))}

            <button
              type="button"
              onClick={handleExit}
              className="min-h-[44px] px-4 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer underline decoration-[var(--ink-sky)] underline-offset-4 text-[var(--ink-sky)] hover:text-[var(--ink-umber)]"
            >
              Uygulamaya dön
            </button>
          </div>
        </header>

        {/* Interactive OKLab Sun Elevation & Moon Illumination Controls */}
        <section
          aria-label="OKLab ve ay evresi kontrolleri"
          className="grid grid-cols-1 lg:grid-cols-2 gap-6 border-b border-[var(--rule-pencil)]/70 pb-6"
        >
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3 text-xs">
              <label htmlFor="debug-sun-elev" className="font-medium text-[var(--ink-umber)]">
                Güneş Yüksekliği (OKLab Geçişi)
              </label>
              <span className="font-mono tabular-nums text-[var(--ink-walnut)]">
                {sunElevation >= 0 ? `+${sunElevation.toFixed(2)}` : sunElevation.toFixed(2)}
              </span>
            </div>
            <input
              id="debug-sun-elev"
              type="range"
              min={-0.5}
              max={0.65}
              step={0.01}
              value={sunElevation}
              onChange={(e) => setSunElevation(Number.parseFloat(e.target.value))}
              className="w-full h-11 accent-[var(--ink-sky)] cursor-pointer"
            />
            <div className="flex items-center justify-between text-[11px] tabular-nums text-[var(--ink-pencil)]">
              <span>-0.50 Gece</span>
              <span>0.00 Kayısı Ufuk</span>
              <span>+0.65 Öğle</span>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="font-medium text-[var(--ink-umber)]">
                Ay Evresi (Yeni Ay &lt; %3 yalnızca yıldızlar)
              </span>
              <span className="font-mono tabular-nums text-[var(--ink-walnut)]">
                %{moonPreset.pct}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {MOON_PRESETS.map((preset, idx) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setMoonPresetIdx(idx)}
                  className={`min-h-[44px] px-3 rounded-lg text-xs whitespace-nowrap shrink-0 cursor-pointer border border-[var(--rule-pencil)] transition-colors ${
                    moonPresetIdx === idx
                      ? 'bg-[var(--paper-parchment)] font-medium text-[var(--ink-umber)]'
                      : 'text-[var(--ink-walnut)] hover:text-[var(--ink-umber)]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* OKLab Continuous Dusk-to-Night Color Transect & Value Hierarchy */}
        <section aria-label="OKLab renk geçiş şeridi" className="space-y-3 border-b border-[var(--rule-pencil)]/70 pb-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-editorial text-lg font-medium text-[var(--ink-umber)]">
              OKLab Güneş Yüksekliği Renk Geçiş Şeridi
            </h2>
            <p className="text-xs tabular-nums text-[var(--ink-walnut)]">
              Açıklık (L): Ay {hierarchyChecks.lMoon.toFixed(2)} · Bulut{' '}
              {hierarchyChecks.lCloud.toFixed(2)} · Uzak Tepe {hierarchyChecks.lHill.toFixed(2)} ·
              Gökyüzü {hierarchyChecks.lSky.toFixed(2)} · Ağaçlar {hierarchyChecks.lTree.toFixed(2)}
              {activeTone === 'night' && (
                <span> · Sıra: {hierarchyChecks.nightOrderOk ? 'doğrulandı' : 'kontrol et'}</span>
              )}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {OKLAB_TRANSECT_STEPS.map((step) => {
              const p = resolveScenePalette(step.elev, step.elev >= -0.02, 'clear');
              const isSelected = Math.abs(sunElevation - step.elev) < 0.03;
              return (
                <button
                  key={step.label}
                  type="button"
                  onClick={() => setSunElevation(step.elev)}
                  className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-[var(--ink-sky)] bg-[var(--paper-parchment)]/60'
                      : 'border-[var(--rule-pencil)]/70 hover:border-[var(--ink-walnut)]'
                  }`}
                >
                  <div className="h-14 w-full rounded overflow-hidden flex flex-col">
                    <div className="flex-1" style={{ backgroundColor: p.skyTop }} />
                    <div className="flex-1" style={{ backgroundColor: p.skyHorizon }} />
                    <div className="h-2.5" style={{ backgroundColor: p.horizonWarm }} />
                    <div className="h-2" style={{ backgroundColor: p.nearHill }} />
                  </div>
                  <div className="mt-2 flex items-center gap-1">
                    {[p.moonCream, p.cloudFill, p.farHill, p.trees].map((hex, i) => (
                      <span
                        key={`${hex}-${i}`}
                        className="h-3 flex-1 rounded-xs border border-black/10"
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                  </div>
                  <div className="mt-1.5 text-[11px] font-medium text-[var(--ink-umber)] truncate">
                    {step.label}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-[var(--ink-pencil)]">
                    {step.elev >= 0 ? `+${step.elev.toFixed(2)}` : step.elev.toFixed(2)} · {p.skyHorizon}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Live Horizon Landscape + Compact Vignette Preview */}
        <section aria-label="Suluboya sahne ve vignette önizlemesi" className="space-y-3">
          <p className="text-xs text-[var(--ink-pencil)]">
            Geniş Yatay Manzara + Sıcaklık Yanı Küçük Amblem Vignette (gerçek kağıt dokusu üzerinde)
          </p>
          <WatercolorSkyStage scene={previewScene} />
          <div className="flex items-center gap-4 pt-2">
            <WatercolorHeroIllustration
              scene={previewScene}
              conditionLabel="Parçalı Bulutlu"
              width={148}
              height={114}
            />
            <div>
              <span className="font-editorial text-5xl tabular-nums">14°</span>
              <p className="mt-1 text-xs text-[var(--ink-pencil)]">
                {moonPreset.pct < 3 && sunElevation < -0.02
                  ? 'Yeni Ay (< %3): manzarada ay gizli, yalnızca yıldızlar'
                  : `Ay aydınlanması: %${moonPreset.pct}`}
              </p>
            </div>
          </div>
        </section>

        {/* Full condition x day/night matrix at 32px, 48px, 96px */}
        <section aria-label="Tüm koşul simgeleri matrisi" className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {ALL_WATERCOLOR_CONDITIONS.map((cond) => (
            <div
              key={cond}
              className="border-t border-[var(--rule-pencil)]/60 pt-4 space-y-3"
            >
              <div className="text-sm font-medium text-[var(--ink-umber)]">
                {CONDITION_TITLES[cond]}
              </div>
              <div className="grid grid-cols-2 gap-4">
                {[true, false].map((isDay) => (
                  <div key={String(isDay)} className="space-y-2">
                    <span className="block text-xs text-[var(--ink-pencil)]">
                      {isDay ? 'Gündüz' : 'Gece'}
                    </span>
                    <div className="flex items-end gap-4">
                      {DEBUG_SIZES.map((sz) => (
                        <DebugSpriteCell
                          key={sz}
                          condition={cond}
                          isDay={isDay}
                          paperTone={activeTone}
                          sunElevation={sunElevation}
                          moonPhase={moonPreset.phase}
                          size={sz}
                          onAssertResult={handleAssertResult}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
