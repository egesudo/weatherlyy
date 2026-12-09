import { PaperThemeId, TimeOfDayTone } from '../types/weather';

interface PaperTextureLayerProps {
  paperTone?: TimeOfDayTone;
  paperTheme?: PaperThemeId;
}

function resolveGlowStyle(paperTheme: PaperThemeId, isNight: boolean): string {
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
}: PaperTextureLayerProps) {
  const isNight = paperTone === 'night' || paperTheme === 'indigo';

  return (
    <>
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

      {/* Cold-press cotton rag grain & atmospheric theme glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-75"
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
    </>
  );
}
