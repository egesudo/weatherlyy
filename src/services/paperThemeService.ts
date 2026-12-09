import { PaperThemeId, TimeOfDayTone } from '../types/weather';

export interface PaperThemeOption {
  id: PaperThemeId;
  label: string;
  mood: string;
  previewBg: string;
  previewWash: string;
  previewInk: string;
  previewAccent: string;
  fixedSurfaceTone: TimeOfDayTone | null;
}

const PAPER_THEME_STORAGE_KEY = 'alder_sky_paper_theme_v1';

export const PAPER_THEMES: PaperThemeOption[] = [
  {
    id: 'auto',
    label: 'Otomatik',
    mood: 'Konumun güneş saatine göre gün boyu değişir',
    previewBg: '#FBF8F1',
    previewWash: '#D5E2EA',
    previewInk: '#2F2721',
    previewAccent: '#4E748C',
    fixedSurfaceTone: null,
  },
  {
    id: 'cream',
    label: 'Krem',
    mood: 'Sıcak fildişi stüdyo kağıdı · berrak odak',
    previewBg: '#FBF8F1',
    previewWash: '#EFE6D5',
    previewInk: '#2F2721',
    previewAccent: '#9E5338',
    fixedSurfaceTone: 'day',
  },
  {
    id: 'apricot',
    label: 'Kayısı',
    mood: 'Gün batımı sıcaklığı · dingin ve yumuşak',
    previewBg: '#F7EBDD',
    previewWash: '#E4CCB2',
    previewInk: '#2D221B',
    previewAccent: '#9A4A2E',
    fixedSurfaceTone: 'twilight',
  },
  {
    id: 'sage',
    label: 'Ada Çayı',
    mood: 'Bitkisel mineral kağıt · doğal huzur',
    previewBg: '#EEF2EA',
    previewWash: '#D6E0D2',
    previewInk: '#232D26',
    previewAccent: '#3A6450',
    fixedSurfaceTone: 'day',
  },
  {
    id: 'mist',
    label: 'Sis Mavisi',
    mood: 'Sabah kıyısı serinliği · ferah ve açık',
    previewBg: '#EDF2F6',
    previewWash: '#D4DFE9',
    previewInk: '#1F2933',
    previewAccent: '#345F7D',
    fixedSurfaceTone: 'day',
  },
  {
    id: 'indigo',
    label: 'Gece İndigo',
    mood: 'Yıldızlı gökyüzü indigosu · serin akşam sükuneti',
    previewBg: '#1E2436',
    previewWash: '#303852',
    previewInk: '#EEF0F6',
    previewAccent: '#95B8DE',
    fixedSurfaceTone: 'night',
  },
];

const VALID_THEME_IDS = new Set<PaperThemeId>(PAPER_THEMES.map((t) => t.id));

export function isPaperThemeId(value: string | null | undefined): value is PaperThemeId {
  return Boolean(value && VALID_THEME_IDS.has(value as PaperThemeId));
}

export function loadPaperTheme(): PaperThemeId {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(PAPER_THEME_STORAGE_KEY);
    return isPaperThemeId(raw) ? raw : 'auto';
  } catch {
    return 'auto';
  }
}

export function persistPaperTheme(themeId: PaperThemeId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PAPER_THEME_STORAGE_KEY, themeId);
  } catch {
    // ignore storage errors
  }
}

export function getPaperThemeOption(themeId: PaperThemeId): PaperThemeOption {
  return PAPER_THEMES.find((t) => t.id === themeId) ?? PAPER_THEMES[0];
}

/**
 * Resolves contrast polarity ('day' | 'twilight' | 'night') for text, glyphs, and cotton-rag glow
 * based on user-selected paper theme + active location's solar tone when in 'auto'.
 */
export function resolveEffectiveSurfaceTone(
  themeId: PaperThemeId,
  locationTone: TimeOfDayTone
): TimeOfDayTone {
  const option = getPaperThemeOption(themeId);
  return option.fixedSurfaceTone ?? locationTone;
}

export function formatLocationToneTurkish(tone: TimeOfDayTone): string {
  if (tone === 'night') return 'Gece';
  if (tone === 'twilight') return 'Alacakaranlık';
  return 'Gündüz';
}

export function resolveThemeMetaColor(
  themeId: PaperThemeId,
  surfaceTone: TimeOfDayTone
): string {
  if (themeId === 'auto') {
    if (surfaceTone === 'night') return '#2B2622';
    if (surfaceTone === 'twilight') return '#F6EDE0';
    return '#FBF8F1';
  }
  return getPaperThemeOption(themeId).previewBg;
}

