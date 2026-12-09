import { WatercolorCondition } from './watercolorTypes';

export interface OklabColor {
  L: number;
  a: number;
  b: number;
}

export interface ResolvedScenePalette {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  horizonWarm: string;
  cloudFill: string;
  cloudRim: string;
  moonCream: string;
  moonHalo: string;
  sunCore: string;
  sunHalo: string;
  farHill: string;
  nearHill: string;
  trees: string;
  rain: string;
  lightning: string;
  pencilInk: string;
  paperBase: string;
}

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

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

export function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return [0.5, 0.5, 0.5];
  return [
    ((num >> 16) & 0xff) / 255,
    ((num >> 8) & 0xff) / 255,
    (num & 0xff) / 255,
  ];
}

export function rgb01ToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.round(clamp01(v) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

export function hexToOklab(hex: string): OklabColor {
  const [sr, sg, sb] = hexToRgb01(hex);
  const r = srgbToLinear(sr);
  const g = srgbToLinear(sg);
  const b = srgbToLinear(sb);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  return {
    L: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  };
}

export function oklabToHex(lab: OklabColor): string {
  const l_ = lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b;
  const m_ = lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b;
  const s_ = lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const b = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return rgb01ToHex(linearToSrgb(r), linearToSrgb(g), linearToSrgb(b));
}

export function lerpOklabHex(hexA: string, hexB: string, t: number): string {
  const x = clamp01(t);
  if (x <= 0.001) return hexA.toUpperCase();
  if (x >= 0.999) return hexB.toUpperCase();
  const labA = hexToOklab(hexA);
  const labB = hexToOklab(hexB);
  return oklabToHex({
    L: labA.L + (labB.L - labA.L) * x,
    a: labA.a + (labB.a - labA.a) * x,
    b: labA.b + (labB.b - labA.b) * x,
  });
}

export function getOklabLightness(hex: string): number {
  return hexToOklab(hex).L;
}

// Strict value hierarchy at night:
// moon/stars (brightest #F1E6C8) > cloud (#6F7794) > hills (#3C4A66 / #2F4452) > sky (#2E3A5C -> #4A4F73) > trees (#26363A)
export const NIGHT_PALETTE: ResolvedScenePalette = {
  skyTop: '#2E3A5C',
  skyMid: '#3B4467',
  skyHorizon: '#4A4F73',
  horizonWarm: '#8A6F67',
  cloudFill: '#6F7794',
  cloudRim: '#4F5775',
  moonCream: '#F1E6C8',
  moonHalo: '#8E9BB8',
  sunCore: '#F2DF9F',
  sunHalo: '#FAF0C8',
  farHill: '#3C4A66',
  nearHill: '#2F4452',
  trees: '#26363A',
  rain: '#7FA3C7',
  lightning: '#E6B94A',
  pencilInk: '#C4B69F',
  paperBase: '#2B2622',
};

// Warm apricot dusk horizon transition anchor
export const DUSK_PALETTE: ResolvedScenePalette = {
  skyTop: '#6A81A2',
  skyMid: '#B9A098',
  skyHorizon: '#EBAC84',
  horizonWarm: '#F2B886',
  cloudFill: '#F0DEC9',
  cloudRim: '#9C827E',
  moonCream: '#F6EBD0',
  moonHalo: '#D4B6A4',
  sunCore: '#D97B55',
  sunHalo: '#F5C99B',
  farHill: '#6E7C88',
  nearHill: '#4A5F57',
  trees: '#31413C',
  rain: '#7398B5',
  lightning: '#E6B94A',
  pencilInk: '#615346',
  paperBase: '#F6EDE0',
};

// Crisp editorial daylight anchor
export const DAY_PALETTE: ResolvedScenePalette = {
  skyTop: '#8FAEC2',
  skyMid: '#B8CEDB',
  skyHorizon: '#D5E2EA',
  horizonWarm: '#FAF0C8',
  cloudFill: '#F4F7F9',
  cloudRim: '#8FAEC2',
  moonCream: '#FAF0C8',
  moonHalo: '#D5E2EA',
  sunCore: '#F2DF9F',
  sunHalo: '#FAF0C8',
  farHill: '#9DB4C0',
  nearHill: '#729074',
  trees: '#34473E',
  rain: '#4E748C',
  lightning: '#E6B94A',
  pencilInk: '#6B5E52',
  paperBase: '#FBF8F1',
};

function interpolatePalette(
  a: ResolvedScenePalette,
  b: ResolvedScenePalette,
  t: number
): ResolvedScenePalette {
  const s = smoothstep(t);
  return {
    skyTop: lerpOklabHex(a.skyTop, b.skyTop, s),
    skyMid: lerpOklabHex(a.skyMid, b.skyMid, s),
    skyHorizon: lerpOklabHex(a.skyHorizon, b.skyHorizon, s),
    horizonWarm: lerpOklabHex(a.horizonWarm, b.horizonWarm, s),
    cloudFill: lerpOklabHex(a.cloudFill, b.cloudFill, s),
    cloudRim: lerpOklabHex(a.cloudRim, b.cloudRim, s),
    moonCream: lerpOklabHex(a.moonCream, b.moonCream, s),
    moonHalo: lerpOklabHex(a.moonHalo, b.moonHalo, s),
    sunCore: lerpOklabHex(a.sunCore, b.sunCore, s),
    sunHalo: lerpOklabHex(a.sunHalo, b.sunHalo, s),
    farHill: lerpOklabHex(a.farHill, b.farHill, s),
    nearHill: lerpOklabHex(a.nearHill, b.nearHill, s),
    trees: lerpOklabHex(a.trees, b.trees, s),
    rain: lerpOklabHex(a.rain, b.rain, s),
    lightning: lerpOklabHex(a.lightning, b.lightning, s),
    pencilInk: lerpOklabHex(a.pencilInk, b.pencilInk, s),
    paperBase: lerpOklabHex(a.paperBase, b.paperBase, s),
  };
}

/**
 * Continuously resolves watercolor scene colors in OKLab color space by sunElevation (-1..1).
 * Transitions smoothly: Night (-0.18 and below) <-> Warm Apricot Dusk (~0.0) <-> Day (+0.25 and above).
 */
export function resolveScenePalette(
  sunElevation: number,
  isDay: boolean,
  condition: WatercolorCondition = 'clear'
): ResolvedScenePalette {
  // Clamp elevation smoothly relative to isDay so preview/icon slots with isDay=false always get crisp night
  const effectiveElev =
    !isDay && sunElevation > -0.02
      ? -0.25
      : isDay && sunElevation < -0.1
        ? 0.35
        : sunElevation;

  let base: ResolvedScenePalette;
  if (effectiveElev <= -0.18) {
    base = { ...NIGHT_PALETTE };
  } else if (effectiveElev <= 0.02) {
    // Night (-0.18) -> Warm Apricot Dusk (0.02)
    base = interpolatePalette(NIGHT_PALETTE, DUSK_PALETTE, (effectiveElev + 0.18) / 0.2);
  } else if (effectiveElev <= 0.26) {
    // Warm Apricot Dusk (0.02) -> Full Day (0.26)
    base = interpolatePalette(DUSK_PALETTE, DAY_PALETTE, (effectiveElev - 0.02) / 0.24);
  } else {
    base = { ...DAY_PALETTE };
  }

  // Condition adjustments (subtle OKLab weathering while strictly preserving night value hierarchy)
  if (condition === 'thunderstorms' || condition === 'heavyRain') {
    const stormSlateSky = isDay ? '#5C6F7E' : '#28324E';
    const stormSlateCloud = isDay ? '#6E818F' : '#6F7794';
    const stormRim = isDay ? '#455866' : '#4F5775';
    return {
      ...base,
      skyTop: lerpOklabHex(base.skyTop, stormSlateSky, isDay ? 0.55 : 0.25),
      skyHorizon: lerpOklabHex(base.skyHorizon, isDay ? '#8A9AA6' : '#43496B', isDay ? 0.45 : 0.2),
      cloudFill: lerpOklabHex(base.cloudFill, stormSlateCloud, isDay ? 0.68 : 0.15),
      cloudRim: lerpOklabHex(base.cloudRim, stormRim, isDay ? 0.65 : 0.15),
    };
  }

  if (condition === 'overcast' || condition === 'fog') {
    return {
      ...base,
      skyTop: lerpOklabHex(base.skyTop, isDay ? '#9AAAB5' : '#2E3A5C', 0.35),
      cloudFill: lerpOklabHex(base.cloudFill, isDay ? '#CBD3D8' : '#6F7794', 0.45),
    };
  }

  if (condition === 'snow' || condition === 'snowShowers') {
    return {
      ...base,
      farHill: lerpOklabHex(base.farHill, isDay ? '#CBD3D8' : '#4A5873', isDay ? 0.6 : 0.28),
      nearHill: lerpOklabHex(base.nearHill, isDay ? '#B8CEDB' : '#3C4D60', isDay ? 0.55 : 0.25),
    };
  }

  return base;
}
