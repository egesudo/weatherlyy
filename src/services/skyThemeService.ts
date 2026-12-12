import { SceneState } from '../types/weather';
import {
  DAY_PALETTE,
  DUSK_PALETTE,
  NIGHT_PALETTE,
  OklabColor,
  hexToOklab,
  hexToRgb01,
  lerpOklabHex,
  oklabToHex,
  resolveScenePalette,
} from '../watercolor/oklab';
import { WatercolorCondition } from '../watercolor/watercolorTypes';

export interface ResolvedSkyTheme {
  vars: Record<string, string>;
  key: string;
}

export interface ThemeControllerOptions {
  now?: () => number;
  minIntervalMs?: number;
  elevationThreshold?: number;
}

export interface ThemeUpdateOptions {
  mode?: 'normal' | 'preview';
  nowMs?: number;
}

export interface SkyThemeController {
  update: (
    scene: SceneState,
    condition: WatercolorCondition,
    options?: ThemeUpdateOptions
  ) => ResolvedSkyTheme | null;
  getCurrent: () => ResolvedSkyTheme | null;
  reset: () => void;
}

interface RgbaAnchor {
  hex: string;
  alpha: number;
}

interface SkyThemeAnchor {
  paperIvory: string;
  paperWash: string;
  paperParchment: string;
  inkUmber: string;
  inkWalnut: string;
  inkPencil: string;
  rulePencil: string;
  inkAccent: string;
  inkSky: string;
  bannerSky: RgbaAnchor;
  bannerWarn: RgbaAnchor;
  bannerErr: RgbaAnchor;
  bannerOk: RgbaAnchor;
  selectionWash: RgbaAnchor;
  ruleFade: RgbaAnchor;
  windowTint: RgbaAnchor;
}

const NIGHT_ANCHOR: SkyThemeAnchor = {
  paperIvory: NIGHT_PALETTE.paperBase,
  paperWash: '#342E29',
  paperParchment: '#3F3832',
  inkUmber: '#F1E6D2',
  inkWalnut: '#D5C8B3',
  inkPencil: NIGHT_PALETTE.pencilInk,
  rulePencil: '#574E45',
  inkAccent: '#E89D7E',
  inkSky: '#9FC1D6',
  bannerSky: { hex: NIGHT_PALETTE.skyHorizon, alpha: 0.36 },
  bannerWarn: { hex: NIGHT_PALETTE.lightning, alpha: 0.22 },
  bannerErr: { hex: '#C47557', alpha: 0.28 },
  bannerOk: { hex: '#567056', alpha: 0.32 },
  selectionWash: { hex: NIGHT_PALETTE.moonHalo, alpha: 0.28 },
  ruleFade: { hex: '#F1E6D2', alpha: 0.22 },
  windowTint: { hex: NIGHT_PALETTE.sunCore, alpha: 0.08 },
};

const DUSK_ANCHOR: SkyThemeAnchor = {
  paperIvory: DUSK_PALETTE.paperBase,
  paperWash: '#EDE0CE',
  paperParchment: '#E3D3BD',
  inkUmber: '#2A221B',
  inkWalnut: '#52453A',
  inkPencil: DUSK_PALETTE.pencilInk,
  rulePencil: '#CFC0AB',
  inkAccent: '#9A4D33',
  inkSky: '#44677E',
  bannerSky: { hex: '#B8CEDB', alpha: 0.48 },
  bannerWarn: { hex: '#F2DF9F', alpha: 0.56 },
  bannerErr: { hex: '#ECC9B9', alpha: 0.52 },
  bannerOk: { hex: '#DCE4D9', alpha: 0.62 },
  selectionWash: { hex: '#C47557', alpha: 0.25 },
  ruleFade: { hex: '#52453A', alpha: 0.26 },
  windowTint: { hex: DUSK_PALETTE.horizonWarm, alpha: 0.15 },
};

const DAY_ANCHOR: SkyThemeAnchor = {
  paperIvory: DAY_PALETTE.paperBase,
  paperWash: '#F5EFE3',
  paperParchment: '#EFE6D5',
  inkUmber: '#2F2721',
  inkWalnut: '#5A4E43',
  inkPencil: DAY_PALETTE.pencilInk,
  rulePencil: '#D9CFC0',
  inkAccent: '#9E5338',
  inkSky: DAY_PALETTE.rain,
  bannerSky: { hex: DAY_PALETTE.skyHorizon, alpha: 0.52 },
  bannerWarn: { hex: DAY_PALETTE.sunHalo, alpha: 0.65 },
  bannerOk: { hex: '#DCE4D9', alpha: 0.72 },
  bannerErr: { hex: '#ECC9B9', alpha: 0.45 },
  selectionWash: { hex: DAY_PALETTE.skyTop, alpha: 0.28 },
  ruleFade: { hex: '#5A4E43', alpha: 0.25 },
  windowTint: { hex: DAY_PALETTE.sunHalo, alpha: 0.18 },
};

// Keep Dusk and Night windowTint alphas <= 0.18 as well (already 0.08 in Night).
export const WINDOW_TINT_MAX_ALPHA = 0.18;

export const SKY_THEME_VAR_NAMES = [
  '--paper-ivory',
  '--paper-wash',
  '--paper-parchment',
  '--ink-umber',
  '--ink-walnut',
  '--ink-pencil',
  '--rule-pencil',
  '--ink-accent',
  '--ink-sky',
  '--banner-sky',
  '--banner-warn',
  '--banner-err',
  '--banner-ok',
  '--selection-wash',
  '--rule-fade',
  '--window-tint',
  '--window-tint-rgb',
  '--sky-top',
  '--sky-mid',
  '--sky-horizon',
] as const;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb01(hex);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function wcagContrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function formatRgbTriple(hex: string): string {
  const [r, g, b] = hexToRgb01(hex);
  const ri = Math.round(clamp01(r) * 255);
  const gi = Math.round(clamp01(g) * 255);
  const bi = Math.round(clamp01(b) * 255);
  return `${ri}, ${gi}, ${bi}`;
}

function formatRgba(hex: string, alpha: number): string {
  const a = Math.round(clamp01(alpha) * 100) / 100;
  return `rgba(${formatRgbTriple(hex)}, ${a})`;
}

function lerpRgbaAnchor(a: RgbaAnchor, b: RgbaAnchor, s: number): RgbaAnchor {
  return {
    hex: lerpOklabHex(a.hex, b.hex, s),
    alpha: a.alpha + (b.alpha - a.alpha) * s,
  };
}

function interpolateAnchor(a: SkyThemeAnchor, b: SkyThemeAnchor, t: number): SkyThemeAnchor {
  const s = smoothstep(t);
  return {
    paperIvory: lerpOklabHex(a.paperIvory, b.paperIvory, s),
    paperWash: lerpOklabHex(a.paperWash, b.paperWash, s),
    paperParchment: lerpOklabHex(a.paperParchment, b.paperParchment, s),
    inkUmber: lerpOklabHex(a.inkUmber, b.inkUmber, s),
    inkWalnut: lerpOklabHex(a.inkWalnut, b.inkWalnut, s),
    inkPencil: lerpOklabHex(a.inkPencil, b.inkPencil, s),
    rulePencil: lerpOklabHex(a.rulePencil, b.rulePencil, s),
    inkAccent: lerpOklabHex(a.inkAccent, b.inkAccent, s),
    inkSky: lerpOklabHex(a.inkSky, b.inkSky, s),
    bannerSky: lerpRgbaAnchor(a.bannerSky, b.bannerSky, s),
    bannerWarn: lerpRgbaAnchor(a.bannerWarn, b.bannerWarn, s),
    bannerErr: lerpRgbaAnchor(a.bannerErr, b.bannerErr, s),
    bannerOk: lerpRgbaAnchor(a.bannerOk, b.bannerOk, s),
    selectionWash: lerpRgbaAnchor(a.selectionWash, b.selectionWash, s),
    ruleFade: lerpRgbaAnchor(a.ruleFade, b.ruleFade, s),
    windowTint: lerpRgbaAnchor(a.windowTint, b.windowTint, s),
  };
}

interface ConditionOklabDelta {
  chromaScale: number;
  deltaA: number;
  deltaB: number;
  tintDeltaL: number;
}

function getConditionDelta(condition: WatercolorCondition): ConditionOklabDelta {
  switch (condition) {
    case 'thunderstorms':
    case 'heavyRain':
      return { chromaScale: 0.78, deltaA: -0.008, deltaB: -0.022, tintDeltaL: 0 };
    case 'lightRain':
    case 'drizzle':
      return { chromaScale: 0.86, deltaA: -0.005, deltaB: -0.015, tintDeltaL: 0 };
    case 'snow':
    case 'snowShowers':
      return { chromaScale: 0.64, deltaA: -0.003, deltaB: -0.008, tintDeltaL: 0.055 };
    case 'fog':
      return { chromaScale: 0.68, deltaA: 0, deltaB: -0.004, tintDeltaL: 0.045 };
    case 'sunrise':
    case 'sunset':
      return { chromaScale: 1.06, deltaA: 0.012, deltaB: 0.022, tintDeltaL: 0 };
    case 'clear':
      return { chromaScale: 1.02, deltaA: 0.008, deltaB: 0.016, tintDeltaL: 0 };
    case 'mainlyClear':
      return { chromaScale: 1.0, deltaA: 0.004, deltaB: 0.008, tintDeltaL: 0 };
    case 'cloudy':
    case 'overcast':
      return { chromaScale: 0.88, deltaA: -0.002, deltaB: -0.008, tintDeltaL: 0 };
    case 'windy':
      return { chromaScale: 0.94, deltaA: -0.003, deltaB: -0.009, tintDeltaL: 0 };
    case 'partlyCloudy':
    default:
      return { chromaScale: 1, deltaA: 0, deltaB: 0, tintDeltaL: 0 };
  }
}

function applyOklabOffset(
  hex: string,
  delta: ConditionOklabDelta,
  allowLightnessShift: boolean
): string {
  if (
    delta.chromaScale === 1 &&
    delta.deltaA === 0 &&
    delta.deltaB === 0 &&
    (!allowLightnessShift || delta.tintDeltaL === 0)
  ) {
    return hex.toUpperCase();
  }
  const lab = hexToOklab(hex);
  const nextL = allowLightnessShift ? clamp01(lab.L + delta.tintDeltaL) : lab.L;
  const nextA = lab.a * delta.chromaScale + delta.deltaA;
  const nextB = lab.b * delta.chromaScale + delta.deltaB;
  return oklabToHex({ L: nextL, a: nextA, b: nextB });
}

/**
 * Ensures `fgHex` meets `minRatio` WCAG 2.1 contrast against `bgHex` by shifting OKLab L
 * toward the higher-contrast pole (black or white). If sRGB gamut clamping prevents
 * pure L shift from reaching `minRatio`, gracefully reduces chroma toward the pole.
 */
export function ensureContrastOklab(
  fgHex: string,
  bgHex: string,
  minRatio: number
): string {
  if (wcagContrastRatio(fgHex, bgHex) >= minRatio) {
    return fgHex.toUpperCase();
  }

  const blackContrast = wcagContrastRatio('#000000', bgHex);
  const whiteContrast = wcagContrastRatio('#FFFFFF', bgHex);
  const targetL = blackContrast >= whiteContrast ? 0 : 1;
  const poleHex = targetL === 0 ? '#000000' : '#FFFFFF';
  const lab = hexToOklab(fgHex);

  // 1. Shift OKLab L monotonically toward targetL while preserving chroma (a, b)
  let lo = 0;
  let hi = 1;
  let bestHex: string | null = null;

  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2;
    const candidateLab: OklabColor = {
      L: lab.L + (targetL - lab.L) * mid,
      a: lab.a,
      b: lab.b,
    };
    const candidateHex = oklabToHex(candidateLab);
    const ratio = wcagContrastRatio(candidateHex, bgHex);
    if (ratio >= minRatio) {
      bestHex = candidateHex;
      hi = mid;
    } else {
      lo = mid;
    }
  }

  if (bestHex && wcagContrastRatio(bestHex, bgHex) >= minRatio) {
    return bestHex;
  }

  // 2. If chroma forced gamut clamping before reaching minRatio, blend toward achromatic pole
  lo = 0;
  hi = 1;
  let poleBest = poleHex;
  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2;
    const candidateHex = oklabToHex({
      L: lab.L + (targetL - lab.L) * mid,
      a: lab.a * (1 - mid),
      b: lab.b * (1 - mid),
    });
    if (wcagContrastRatio(candidateHex, bgHex) >= minRatio) {
      poleBest = candidateHex;
      hi = mid;
    } else {
      lo = mid;
    }
  }

  return wcagContrastRatio(poleBest, bgHex) >= minRatio ? poleBest : poleHex;
}

export function resolveSkyTheme(
  scene: SceneState,
  condition: WatercolorCondition
): ResolvedSkyTheme {
  const elev = Number.isFinite(scene.sunElevation)
    ? Math.max(-1, Math.min(1, scene.sunElevation))
    : 0.45;

  let base: SkyThemeAnchor;
  if (elev <= -0.18) {
    base = { ...NIGHT_ANCHOR };
  } else if (elev <= 0.02) {
    base = interpolateAnchor(NIGHT_ANCHOR, DUSK_ANCHOR, (elev + 0.18) / 0.2);
  } else if (elev <= 0.26) {
    base = interpolateAnchor(DUSK_ANCHOR, DAY_ANCHOR, (elev - 0.02) / 0.24);
  } else {
    base = { ...DAY_ANCHOR };
  }

  const delta = getConditionDelta(condition);

  // Condition offsets adjust accents, rules, banners, and tints only (never base text lightness)
  const rawAccent = applyOklabOffset(base.inkAccent, delta, false);
  const rawSky = applyOklabOffset(base.inkSky, delta, false);
  const rawRule = applyOklabOffset(base.rulePencil, delta, true);

  const paperIvory = base.paperIvory.toUpperCase();
  const inkUmber = ensureContrastOklab(base.inkUmber, paperIvory, 4.6);
  const inkWalnut = ensureContrastOklab(base.inkWalnut, paperIvory, 4.6);
  const inkPencil = ensureContrastOklab(base.inkPencil, paperIvory, 4.5);
  const inkAccent = ensureContrastOklab(rawAccent, paperIvory, 4.5);
  const inkSky = ensureContrastOklab(rawSky, paperIvory, 4.5);
  const rulePencil = ensureContrastOklab(rawRule, paperIvory, 3.0);

  const tintOffsetRgba = (anchor: RgbaAnchor): string =>
    formatRgba(applyOklabOffset(anchor.hex, delta, true), anchor.alpha);

  const compositeBannerHex = (fgHex: string, alpha: number): string => {
    const [fgR, fgG, fgB] = hexToRgb01(fgHex);
    const [bgR, bgG, bgB] = hexToRgb01(paperIvory);
    const a = Math.round(clamp01(alpha) * 100) / 100;
    const toHex = (v: number) =>
      Math.round(clamp01(v) * 255)
        .toString(16)
        .padStart(2, '0');
    return `#${toHex(fgR * a + bgR * (1 - a))}${toHex(fgG * a + bgG * (1 - a))}${toHex(fgB * a + bgB * (1 - a))}`;
  };

  const formatContrastSafeBanner = (anchor: RgbaAnchor): string => {
    const tintedHex = applyOklabOffset(anchor.hex, delta, true);
    const paperLab = hexToOklab(paperIvory);
    const tintLab = hexToOklab(tintedHex);
    const passes = (hex: string, alpha: number) => {
      const bg = compositeBannerHex(hex, alpha);
      return (
        wcagContrastRatio(inkUmber, bg) >= 4.5 &&
        wcagContrastRatio(inkWalnut, bg) >= 4.5
      );
    };
    if (passes(tintedHex, anchor.alpha)) {
      return formatRgba(tintedHex, anchor.alpha);
    }

    // Shift banner lightness gently toward paperIvory first, preserving subtle wash tint & alpha
    let lo = 0;
    let hi = 1;
    let bestHex = tintedHex;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      const candHex = oklabToHex({
        L: tintLab.L + (paperLab.L - tintLab.L) * mid,
        a: tintLab.a * (1 - mid * 0.35),
        b: tintLab.b * (1 - mid * 0.35),
      });
      if (passes(candHex, anchor.alpha)) {
        bestHex = candHex;
        hi = mid;
      } else {
        lo = mid;
      }
    }
    if (passes(bestHex, anchor.alpha)) {
      return formatRgba(bestHex, anchor.alpha);
    }

    // Fallback: reduce quantized alpha step by step until >= 4.5 passes (down to 0)
    const maxPct = Math.round(clamp01(anchor.alpha) * 100);
    for (let pct = maxPct; pct >= 0; pct--) {
      const candidateAlpha = pct / 100;
      if (passes(bestHex, candidateAlpha)) {
        return formatRgba(bestHex, candidateAlpha);
      }
    }
    return formatRgba(paperIvory, 0);
  };

  const windowTintHex = applyOklabOffset(base.windowTint.hex, delta, true);
  const windowTintAlpha = Math.min(WINDOW_TINT_MAX_ALPHA, base.windowTint.alpha);
  const windowTintRgb = formatRgbTriple(windowTintHex);

  const scenePalette = resolveScenePalette(elev, elev >= -0.02, condition);

  const vars: Record<string, string> = {
    '--paper-ivory': paperIvory,
    '--paper-wash': base.paperWash.toUpperCase(),
    '--paper-parchment': base.paperParchment.toUpperCase(),
    '--ink-umber': inkUmber,
    '--ink-walnut': inkWalnut,
    '--ink-pencil': inkPencil,
    '--rule-pencil': rulePencil,
    '--ink-accent': inkAccent,
    '--ink-sky': inkSky,
    '--banner-sky': formatContrastSafeBanner(base.bannerSky),
    '--banner-warn': formatContrastSafeBanner(base.bannerWarn),
    '--banner-err': formatContrastSafeBanner(base.bannerErr),
    '--banner-ok': formatContrastSafeBanner(base.bannerOk),
    '--selection-wash': tintOffsetRgba(base.selectionWash),
    '--rule-fade': tintOffsetRgba(base.ruleFade),
    '--window-tint': formatRgba(windowTintHex, windowTintAlpha),
    '--window-tint-rgb': windowTintRgb,
    '--sky-top': scenePalette.skyTop.toUpperCase(),
    '--sky-mid': scenePalette.skyMid.toUpperCase(),
    '--sky-horizon': scenePalette.skyHorizon.toUpperCase(),
  };

  return {
    vars,
    key: `sky:${elev.toFixed(3)}:${condition}`,
  };
}

export function clearSkyThemeVars(root: HTMLElement): void {
  for (const name of SKY_THEME_VAR_NAMES) {
    root.style.removeProperty(name);
  }
}

export function createThemeController(
  options?: ThemeControllerOptions
): SkyThemeController {
  const now = options?.now ?? (() => Date.now());
  const minIntervalMs = options?.minIntervalMs ?? 60_000;
  const elevationThreshold = options?.elevationThreshold ?? 0.02;

  let lastElevation: number | null = null;
  let lastCondition: WatercolorCondition | null = null;
  let lastEmittedAtMs: number | null = null;
  let current: ResolvedSkyTheme | null = null;

  return {
    update(
      scene: SceneState,
      condition: WatercolorCondition,
      updateOptions?: ThemeUpdateOptions
    ): ResolvedSkyTheme | null {
      const currentTime = updateOptions?.nowMs ?? now();
      const isPreview = updateOptions?.mode === 'preview';
      const activeThreshold = isPreview ? 0.01 : elevationThreshold;
      const elev = Number.isFinite(scene.sunElevation)
        ? Math.max(-1, Math.min(1, scene.sunElevation))
        : 0.45;

      if (current === null || lastElevation === null || lastEmittedAtMs === null) {
        current = resolveSkyTheme(scene, condition);
        lastElevation = elev;
        lastCondition = condition;
        lastEmittedAtMs = currentTime;
        return current;
      }

      const elapsedMs = currentTime - lastEmittedAtMs;
      if (!isPreview && elapsedMs < minIntervalMs) {
        return null;
      }

      const conditionChanged = condition !== lastCondition;
      const elevationMovedEnough = Math.abs(elev - lastElevation) + 1e-9 >= activeThreshold;

      if (!conditionChanged && !elevationMovedEnough) {
        return null;
      }

      current = resolveSkyTheme(scene, condition);
      lastElevation = elev;
      lastCondition = condition;
      lastEmittedAtMs = currentTime;
      return current;
    },

    getCurrent(): ResolvedSkyTheme | null {
      return current;
    },

    reset(): void {
      lastElevation = null;
      lastCondition = null;
      lastEmittedAtMs = null;
      current = null;
    },
  };
}
