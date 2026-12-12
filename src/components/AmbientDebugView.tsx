import { useEffect, useMemo, useState } from 'react';
import { SceneState } from '../types/weather';
import { getAmbientTelemetrySnapshot } from '../watercolor/ambient/ambientPainter';
import {
  AmbientLevel,
  filterActiveLayersForLevel,
  getAmbientSpec,
} from '../watercolor/ambient/ambientSpec';
import {
  ALL_WATERCOLOR_CONDITIONS,
  WatercolorCondition,
} from '../watercolor/watercolorTypes';
import { AmbientFrame, AmbientFrameTelemetry } from './AmbientFrame';
import { PaperTextureLayer } from './PaperTextureLayer';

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

function parseInitialParams(): {
  condition: WatercolorCondition;
  isNight: boolean;
  level: AmbientLevel | null;
} {
  if (typeof window === 'undefined') {
    return { condition: 'clear', isNight: false, level: null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawC = params.get('c') as WatercolorCondition | null;
  const condition =
    rawC && ALL_WATERCOLOR_CONDITIONS.includes(rawC) ? rawC : 'clear';
  const isNight = params.get('night') === '1';
  const rawLevel = params.get('level');
  let level: AmbientLevel | null = null;
  if (rawLevel === '0' || rawLevel === '1' || rawLevel === '2' || rawLevel === '3') {
    level = Number(rawLevel) as AmbientLevel;
  }
  return { condition, isNight, level };
}

function buildDebugScene(
  condition: WatercolorCondition,
  isNight: boolean,
  windSpeed: number
): SceneState {
  const isRain =
    condition === 'drizzle' ||
    condition === 'lightRain' ||
    condition === 'heavyRain';
  const isSnow = condition === 'snow' || condition === 'snowShowers';
  const isStorm = condition === 'thunderstorms';
  const isDawnDusk = condition === 'sunrise' || condition === 'sunset';

  const paperTone = isNight
    ? 'night'
    : isDawnDusk
      ? 'twilight'
      : 'day';

  const isDay = isDawnDusk
    ? condition === 'sunset'
    : !isNight;

  const sunElevation = isNight
    ? -0.35
    : isDawnDusk
      ? 0.04
      : 0.42;

  const cloud =
    condition === 'clear' || isDawnDusk
      ? 0.04
      : condition === 'windy'
        ? 0.08
        : condition === 'mainlyClear'
          ? 0.2
          : condition === 'partlyCloudy'
            ? 0.5
            : condition === 'cloudy'
              ? 0.8
              : condition === 'overcast'
                ? 0.96
                : 0.72;

  const precipIntensity = isStorm
    ? 0.9
    : condition === 'heavyRain'
      ? 0.8
      : condition === 'lightRain'
        ? 0.45
        : condition === 'drizzle'
          ? 0.22
          : condition === 'snowShowers'
            ? 0.72
            : condition === 'snow'
              ? 0.35
              : 0;

  return {
    cloud,
    precipIntensity,
    precipType: isStorm ? 'storm' : isSnow ? 'snow' : isRain ? 'rain' : 'none',
    isDay,
    sunElevation,
    moonPhase: 0.32,
    moonIlluminationPct: 68,
    wind: condition === 'windy' ? Math.max(30, windSpeed) : windSpeed,
    tempTint: isSnow ? 'cold' : 'mild',
    paperTone,
    weatherCode: condition === 'fog' ? 45 : 1,
  };
}

interface AmbientDebugViewProps {
  onExit?: () => void;
}

export function AmbientDebugView({ onExit }: AmbientDebugViewProps) {
  const initial = useMemo(() => parseInitialParams(), []);
  const [condition, setCondition] = useState<WatercolorCondition>(initial.condition);
  const [isNight, setIsNight] = useState<boolean>(initial.isNight);
  const [forcedLevel, setForcedLevel] = useState<AmbientLevel | null>(initial.level);
  const [windSpeed, setWindSpeed] = useState<number>(18);
  const [telemetry, setTelemetry] = useState<AmbientFrameTelemetry>({
    level: initial.level ?? 0,
    lastFrameMs: 0,
    p95FrameMs: 0,
    activeLayers: [],
  });
  const [spriteMb, setSpriteMb] = useState<number>(0);

  const scene = useMemo(
    () => buildDebugScene(condition, isNight, windSpeed),
    [condition, isNight, windSpeed]
  );

  const spec = useMemo(
    () => getAmbientSpec(condition, scene.isDay, scene),
    [condition, scene]
  );

  const effectiveLevel = forcedLevel ?? telemetry.level;
  const activeLayers = useMemo(
    () => filterActiveLayersForLevel(spec, effectiveLevel),
    [spec, effectiveLevel]
  );

  useEffect(() => {
    document.documentElement.dataset.paperTheme = 'cream';
    document.documentElement.dataset.paperTone = scene.paperTone;
  }, [scene.paperTone]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('debug', 'ambient');
    url.searchParams.set('c', condition);
    url.searchParams.set('night', isNight ? '1' : '0');
    if (forcedLevel !== null) {
      url.searchParams.set('level', String(forcedLevel));
    } else {
      url.searchParams.delete('level');
    }
    window.history.replaceState({ debug: 'ambient' }, '', url.toString());
  }, [condition, isNight, forcedLevel]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setSpriteMb(getAmbientTelemetrySnapshot().spriteMb);
    }, 300);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="relative min-h-screen bg-[var(--paper-ivory)] text-[var(--ink-umber)] px-4 sm:px-8 py-8">
      <PaperTextureLayer paperTone={scene.paperTone} paperTheme="cream" />

      <div className="relative z-10 mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--rule-pencil)] pb-4">
          <div>
            <p className="text-xs uppercase tracking-[0.16em] text-[var(--ink-walnut)]">
              Suluboya Ortam İnceleyicisi
            </p>
            <h1 className="font-editorial text-2xl sm:text-3xl font-medium">
              {CONDITION_TITLES[condition]} · {isNight ? 'Gece' : 'Gündüz'}
            </h1>
          </div>

          {onExit && (
            <button
              type="button"
              onClick={onExit}
              className="btn-almanac-secondary whitespace-nowrap shrink-0"
            >
              Ana Görünüme Dön
            </button>
          )}
        </header>

        <section className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          <div className="md:col-span-5 space-y-4 rounded-[var(--radius-surface)] border border-[var(--rule-pencil)] bg-[var(--paper-wash)]/70 p-4">
            <div className="flex items-center justify-between text-xs text-[var(--ink-walnut)]">
              <span>Kahraman Vinyet (148×114 px)</span>
              <span className="font-mono tabular-nums">L{effectiveLevel}</span>
            </div>

            <div className="flex items-center justify-center py-3">
              <AmbientFrame
                scene={scene}
                conditionLabel={CONDITION_TITLES[condition]}
                width={148}
                height={114}
                forcedLevel={forcedLevel}
                onTelemetry={setTelemetry}
              />
            </div>

            <div className="border-t border-[var(--rule-fade)] pt-3 grid grid-cols-3 gap-2 text-center font-mono text-xs tabular-nums">
              <div>
                <div className="text-[var(--ink-pencil)]">Seviye</div>
                <div className="font-semibold">L{effectiveLevel}</div>
              </div>
              <div>
                <div className="text-[var(--ink-pencil)]">Kare Süresi</div>
                <div className="font-semibold">{telemetry.lastFrameMs.toFixed(2)} ms</div>
              </div>
              <div>
                <div className="text-[var(--ink-pencil)]">Sprite Önbellek</div>
                <div className="font-semibold">{spriteMb.toFixed(2)} MB</div>
              </div>
            </div>
          </div>

          <div className="md:col-span-7 space-y-5 rounded-[var(--radius-surface)] border border-[var(--rule-pencil)] bg-[var(--paper-wash)]/55 p-4">
            <div className="space-y-2">
              <label
                htmlFor="ambient-condition-select"
                className="block text-xs uppercase tracking-[0.14em] text-[var(--ink-walnut)]"
              >
                Hava Durumu Koşulu (15)
              </label>
              <select
                id="ambient-condition-select"
                value={condition}
                onChange={(e) => setCondition(e.target.value as WatercolorCondition)}
                className="w-full rounded-[var(--radius-control)] border border-[var(--rule-pencil)] bg-[var(--paper-ivory)] px-3 py-2 text-sm text-[var(--ink-umber)]"
              >
                {ALL_WATERCOLOR_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {CONDITION_TITLES[c]} ({c})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <div className="space-y-1">
                <span className="block text-xs uppercase tracking-[0.14em] text-[var(--ink-walnut)]">
                  Zaman Dilimi
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsNight(false)}
                    className={`px-3 py-1.5 text-xs rounded-[var(--radius-control)] border ${
                      !isNight
                        ? 'border-[var(--ink-accent)] bg-[var(--selection-wash)] font-semibold'
                        : 'border-[var(--rule-pencil)]'
                    }`}
                  >
                    Gündüz (night=0)
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsNight(true)}
                    className={`px-3 py-1.5 text-xs rounded-[var(--radius-control)] border ${
                      isNight
                        ? 'border-[var(--ink-accent)] bg-[var(--selection-wash)] font-semibold'
                        : 'border-[var(--rule-pencil)]'
                    }`}
                  >
                    Gece (night=1)
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <span className="block text-xs uppercase tracking-[0.14em] text-[var(--ink-walnut)]">
                  Kalite Yöneticisi (level)
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setForcedLevel(null)}
                    className={`px-2.5 py-1.5 text-xs rounded-[var(--radius-control)] border ${
                      forcedLevel === null
                        ? 'border-[var(--ink-accent)] bg-[var(--selection-wash)] font-semibold'
                        : 'border-[var(--rule-pencil)]'
                    }`}
                  >
                    Oto
                  </button>
                  {([0, 1, 2, 3] as AmbientLevel[]).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setForcedLevel(lvl)}
                      className={`px-2.5 py-1.5 text-xs font-mono rounded-[var(--radius-control)] border ${
                        forcedLevel === lvl
                          ? 'border-[var(--ink-accent)] bg-[var(--selection-wash)] font-semibold'
                          : 'border-[var(--rule-pencil)]'
                      }`}
                    >
                      L{lvl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs text-[var(--ink-walnut)]">
                <span>Rüzgar Hızı (eğim / savrulma)</span>
                <span className="font-mono tabular-nums">{windSpeed} km/sa</span>
              </div>
              <input
                type="range"
                min={0}
                max={48}
                step={2}
                value={windSpeed}
                onChange={(e) => setWindSpeed(Number(e.target.value))}
                className="w-full"
              />
            </div>

            <div className="border-t border-[var(--rule-fade)] pt-3 space-y-2">
              <div className="flex items-center justify-between text-xs text-[var(--ink-walnut)]">
                <span>Katman Listesi (L{effectiveLevel} aktif: {activeLayers.length}/{spec.layers.length})</span>
                {spec.flash && (
                  <span className="font-mono">
                    flash: α≤{spec.flash.maxAlpha} · alan≤{Math.round(spec.flash.maxAreaFrac * 100)}%
                    {effectiveLevel >= 1 ? ' (L1+ kapalı)' : ''}
                  </span>
                )}
              </div>
              <ul className="space-y-1 font-mono text-xs tabular-nums">
                {spec.layers.map((layer, idx) => {
                  const enabledAtLevel =
                    effectiveLevel === 0 || layer.minLevel === 0;
                  return (
                    <li
                      key={`${layer.kind}-${idx}`}
                      className={`flex items-center justify-between py-1 border-b border-[var(--rule-fade)] ${
                        enabledAtLevel ? 'text-[var(--ink-umber)]' : 'opacity-45 line-through'
                      }`}
                    >
                      <span>
                        z={layer.z} · {layer.kind}
                        {layer.variant && layer.variant !== 'default' ? ` (${layer.variant})` : ''}
                      </span>
                      <span>
                        ×{layer.count} · {layer.cyclesPerLoop}/döngü · {layer.fps}fps · minL={layer.minLevel}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
