import { describeSky } from '../services/weatherLogicEngine';
import { SceneState, TimeOfDayTone } from '../types/weather';
import { PaintPriority } from '../watercolor/paintQueue';
import { WatercolorForecastCanvas } from './WatercolorCanvasWidgets';

interface GlyphProps {
  weatherCode: number;
  cloudCover?: number | null;
  precipitation?: number | null;
  isDay?: boolean;
  windSpeed?: number;
  paperTone?: TimeOfDayTone;
  scene?: SceneState;
  label?: string;
  size?: 'sm' | 'md' | 'lg' | number;
  className?: string;
  priority?: PaintPriority;
}

const SIZE_MAP = {
  sm: 44,
  md: 46,
  lg: 56,
};

export function WatercolorWeatherGlyph({
  weatherCode,
  cloudCover = null,
  precipitation = null,
  isDay = true,
  windSpeed = 0,
  paperTone = 'day',
  scene,
  label,
  size = 'md',
  className = '',
  priority,
}: GlyphProps) {
  const px = typeof size === 'number' ? size : SIZE_MAP[size];
  const resolved = scene
    ? { sceneParams: scene, label: label ?? 'Gökyüzü' }
    : describeSky({
        weatherCode,
        cloudCover,
        precipitation,
        isDay,
        windSpeed,
        paperTone,
        sunElevationOverride: paperTone === 'night' || !isDay ? -0.45 : paperTone === 'twilight' ? 0 : 0.5,
      });

  return (
    <WatercolorForecastCanvas
      scene={resolved.sceneParams}
      size={px}
      label={label ?? resolved.label}
      className={className}
      priority={priority}
    />
  );
}

/* Lightweight hand-pen SVG UI affordance icons matching the pencil aesthetic */
export function SearchPenIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.2" />
      <path d="M15.2 15.2 L20.2 20.2" />
    </svg>
  );
}

export function PinPenIcon({ filled = false, className = 'h-4 w-4' }: { filled?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} fillOpacity={filled ? 0.22 : 0} stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 20.5 C12 20.5 6.5 14.6 6.5 9.8 A 5.5 5.5 0 1 1 17.5 9.8 C17.5 14.6 12 20.5 12 20.5 Z" />
      <circle cx="12" cy="9.6" r="1.9" />
    </svg>
  );
}

export function BookmarkPenIcon({ filled = false, className = 'h-4 w-4' }: { filled?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} fillOpacity={filled ? 0.24 : 0} stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M7 4.8 C7 4.2 7.4 3.8 8 3.8 H16 C16.6 3.8 17 4.2 17 4.8 V20.2 L12 16.8 L7 20.2 Z" />
    </svg>
  );
}

export function ClosePenIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M6.5 6.5 L17.5 17.5" />
      <path d="M17.5 6.5 L6.5 17.5" />
    </svg>
  );
}

export function WindArrowPen({ degrees, className = 'h-3.5 w-3.5' }: { degrees: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ transform: `rotate(${degrees + 180}deg)` }}
      aria-hidden="true"
    >
      <path d="M12 19 V5" />
      <path d="M7.5 9.5 L12 4.8 L16.5 9.5" />
    </svg>
  );
}

export function LocatePenIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="5.5" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" />
      <path d="M12 3.2 V6.5 M12 17.5 V20.8 M3.2 12 H6.5 M17.5 12 H20.8" />
    </svg>
  );
}

export function RefreshPenIcon({ spinning = false, className = 'h-3.5 w-3.5' }: { spinning?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${className} ${spinning ? 'animate-spin' : ''}`}
      aria-hidden="true"
    >
      <path d="M19.5 10 A 7.8 7.8 0 0 0 6.4 6.5 L4.5 8.4" />
      <path d="M4.5 4.6 V8.4 H8.3" />
      <path d="M4.5 14 A 7.8 7.8 0 0 0 17.6 17.5 L19.5 15.6" />
      <path d="M19.5 19.4 V15.6 H15.7" />
    </svg>
  );
}

export function PalettePenIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3.4 C7.1 3.4 3.4 7.1 3.4 12 C3.4 16.9 7.1 20.6 11.6 20.6 C13.2 20.6 14.3 19.6 14.3 18.2 C14.3 17.4 13.9 16.8 13.5 16.3 C13.1 15.8 13.4 14.8 14.3 14.8 H16.8 C19.1 14.8 20.6 13.2 20.6 10.9 C20.6 6.7 16.8 3.4 12 3.4 Z" />
      <circle cx="8" cy="10.2" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="11.8" cy="7.6" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15.8" cy="9.8" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="8.6" cy="14.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function InstallPenIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 4.2 V14.8" />
      <path d="M8.2 11.2 L12 15 L15.8 11.2" />
      <path d="M4.8 16.5 V18.4 C4.8 19.3 5.5 20 6.4 20 H17.6 C18.5 20 19.2 19.3 19.2 18.4 V16.5" />
    </svg>
  );
}

export function SunArcPenIcon({ active = false, className = 'h-5 w-5' }: { active?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.18 : 0}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4.3" />
      <path d="M12 3.2 V5.3 M12 18.7 V20.8 M3.2 12 H5.3 M18.7 12 H20.8 M5.8 5.8 L7.3 7.3 M16.7 16.7 L18.2 18.2 M18.2 5.8 L16.7 7.3 M7.3 16.7 L5.8 18.2" />
    </svg>
  );
}

export function ClockArcPenIcon({ active = false, className = 'h-5 w-5' }: { active?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.16 : 0}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 7.5 V12 L15.2 14" />
    </svg>
  );
}

export function CalendarLedgerPenIcon({ active = false, className = 'h-5 w-5' }: { active?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.16 : 0}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="4" y="5.5" width="16" height="14.5" rx="2.5" />
      <path d="M8.5 3.6 V7.2 M15.5 3.6 V7.2 M4 10 H20 M8.5 14 H15.5" />
    </svg>
  );
}

export function CompassNotesPenIcon({ active = false, className = 'h-5 w-5' }: { active?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.16 : 0}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.2" />
      <polygon points="14.8,9.2 13.1,13.1 9.2,14.8 10.9,10.9" />
    </svg>
  );
}


