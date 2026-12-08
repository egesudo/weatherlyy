import { describeWeatherCode } from '../services/weatherApi';
import { WatercolorForecastCanvas } from './WatercolorCanvasWidgets';

interface GlyphProps {
  weatherCode: number;
  isDay?: boolean;
  windSpeed?: number;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  sm: 32,
  md: 40,
  lg: 58,
};

export function WatercolorWeatherGlyph({
  weatherCode,
  isDay = true,
  windSpeed = 0,
  size = 'md',
  className = '',
}: GlyphProps) {
  const px = SIZE_MAP[size];
  const { conditionTitle } = describeWeatherCode(weatherCode, isDay);

  return (
    <WatercolorForecastCanvas
      weatherCode={weatherCode}
      isDay={isDay}
      windSpeed={windSpeed}
      size={px}
      label={conditionTitle}
      className={className}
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
