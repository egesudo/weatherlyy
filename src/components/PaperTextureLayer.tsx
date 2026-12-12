import { FLAGS } from '../config/flags';
import { PaperThemeId, TimeOfDayTone } from '../types/weather';
import { WatercolorCondition } from '../watercolor/watercolorTypes';
import { ArtErrorBoundary } from './ArtErrorBoundary';

interface PaperTextureLayerProps {
  paperTone?: TimeOfDayTone;
  paperTheme?: PaperThemeId;
  condition?: WatercolorCondition;
}

function resolveConditionWashColor(
  condition: WatercolorCondition | undefined,
  isNight: boolean
): string {
  if (!condition) return 'transparent';
  switch (condition) {
    case 'thunderstorms':
    case 'heavyRain':
      return isNight ? 'rgba(62, 74, 108, 0.08)' : 'rgba(78, 116, 140, 0.06)';
    case 'lightRain':
    case 'drizzle':
      return isNight ? 'rgba(76, 92, 122, 0.06)' : 'rgba(143, 174, 194, 0.06)';
    case 'snow':
    case 'snowShowers':
    case 'fog':
      return isNight ? 'rgba(182, 194, 212, 0.05)' : 'rgba(213, 226, 234, 0.08)';
    case 'sunrise':
    case 'sunset':
      return isNight ? 'rgba(196, 117, 87, 0.06)' : 'rgba(242, 196, 152, 0.08)';
    case 'clear':
    case 'mainlyClear':
      return isNight ? 'rgba(54, 68, 108, 0.05)' : 'rgba(250, 240, 200, 0.07)';
    case 'windy':
    case 'cloudy':
    case 'overcast':
    case 'partlyCloudy':
    default:
      return isNight ? 'rgba(72, 78, 96, 0.04)' : 'rgba(203, 211, 216, 0.05)';
  }
}

function resolveGlowStyle(paperTheme: PaperThemeId, isNight: boolean): string {
  if (FLAGS.themeV2 && paperTheme === 'auto') {
    const fallbackTint = isNight ? 'rgba(242, 223, 159, 0.08)' : 'rgba(239, 230, 213, 0.42)';
    const fallbackHorizon = isNight ? '#4A4F73' : '#D5E2EA';
    const fallbackMid = isNight ? '#3B4467' : '#B8CEDB';
    return `radial-gradient(circle at 18% 12%, var(--window-tint, ${fallbackTint}) 0%, transparent 52%), radial-gradient(circle at 84% 86%, color-mix(in srgb, var(--sky-horizon, ${fallbackHorizon}) 22%, transparent) 0%, transparent 48%), radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--sky-mid, ${fallbackMid}) 12%, transparent) 0%, transparent 60%)`;
  }

  switch (paperTheme) {
    case 'indigo':
      return 'radial-gradient(circle at 22% 14%, rgba(149, 184, 222, 0.11) 0%, transparent 54%), radial-gradient(circle at 82% 86%, rgba(230, 163, 130, 0.07) 0%, transparent 48%)';
    case 'sage':
      return 'radial-gradient(circle at 14% 12%, rgba(214, 224, 210, 0.5) 0%, transparent 50%), radial-gradient(circle at 86% 86%, rgba(242, 223, 159, 0.22) 0%, transparent 46%)';
    case 'mist':
      return 'radial-gradient(circle at 14% 10%, rgba(184, 206, 219, 0.45) 0%, transparent 52%), radial-gradient(circle at 88% 88%, rgba(212, 223, 233, 0.5) 0%, transparent 46%)';
    case 'apricot':
      return 'radial-gradient(circle at 16% 12%, rgba(242, 184, 134, 0.26) 0%, transparent 50%), radial-gradient(circle at 84% 86%, rgba(235, 172, 132, 0.22) 0%, transparent 46%)';
    case 'cream':
      return 'radial-gradient(circle at 12% 10%, rgba(239, 230, 213, 0.42) 0%, transparent 48%), radial-gradient(circle at 88% 88%, rgba(239, 230, 213, 0.45) 0%, transparent 45%)';
    case 'auto':
    default:
      return isNight
        ? 'radial-gradient(circle at 22% 14%, rgba(242, 223, 159, 0.08) 0%, transparent 52%), radial-gradient(circle at 82% 86%, rgba(196, 117, 87, 0.06) 0%, transparent 48%)'
        : 'radial-gradient(circle at 12% 10%, rgba(239, 230, 213, 0.42) 0%, transparent 48%), radial-gradient(circle at 88% 88%, rgba(239, 230, 213, 0.45) 0%, transparent 45%)';
  }
}

function resolveGrainMatrix(paperTheme: PaperThemeId, isNight: boolean): string {
  if (paperTheme === 'indigo') {
    return '0 0 0 0 0.62  0 0 0 0 0.68  0 0 0 0 0.85  0 0 0 0.04 0';
  }
  if (paperTheme === 'sage') {
    return '0 0 0 0 0.26  0 0 0 0 0.36  0 0 0 0 0.28  0 0 0 0.05 0';
  }
  if (paperTheme === 'mist') {
    return '0 0 0 0 0.28  0 0 0 0 0.36  0 0 0 0 0.44  0 0 0 0.048 0';
  }
  return isNight
    ? '0 0 0 0 0.72  0 0 0 0 0.62  0 0 0 0 0.48  0 0 0 0.045 0'
    : '0 0 0 0 0.42  0 0 0 0 0.36  0 0 0 0 0.30  0 0 0 0.055 0';
}

export function PaperTextureLayer({
  paperTone = 'day',
  paperTheme = 'auto',
  condition,
}: PaperTextureLayerProps) {
  const isNight = paperTone === 'night' || paperTheme === 'indigo';

  return (
    <ArtErrorBoundary
      artId="paper-texture"
      width="100%"
      height="100%"
      rounded="none"
      className="pointer-events-none fixed inset-0 z-0"
    >
      <svg aria-hidden="true" className="pointer-events-none fixed h-0 w-0 overflow-hidden">
        <defs>
          <filter id="cold-press-paper" x="0%" y="0%" width="100%" height="100%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.72"
              numOctaves="4"
              seed="14"
              result="noise"
            />
            <feColorMatrix
              type="matrix"
              values={resolveGrainMatrix(paperTheme, isNight)}
            />
          </filter>
        </defs>
      </svg>

      {/* Smooth condition-reactive atmospheric veil */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 sky-surface-transition"
        style={{
          backgroundColor: resolveConditionWashColor(condition, isNight),
        }}
      />

      {/* Cold-press cotton rag grain & atmospheric theme glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -inset-4 z-0 opacity-75 animate-wash-drift sky-surface-transition"
        style={{
          backgroundImage: resolveGlowStyle(paperTheme, isNight),
        }}
      />
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 h-full w-full opacity-90"
      >
        <rect width="100%" height="100%" filter="url(#cold-press-paper)" />
      </svg>
    </ArtErrorBoundary>
  );
}
