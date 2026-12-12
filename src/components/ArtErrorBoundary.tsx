import { Component, ErrorInfo, ReactNode } from 'react';
import { logDiagnostic } from '../services/geolocationService';

const FAILURE_WINDOW_MS = 60_000;
const KILL_THRESHOLD = 2;

interface CircuitRecord {
  timestamps: number[];
  killed: boolean;
}

const circuitRegistry = new Map<string, CircuitRecord>();

export function recordArtBoundaryFailure(
  artId: string,
  nowMs = Date.now()
): boolean {
  const existing = circuitRegistry.get(artId) ?? { timestamps: [], killed: false };
  const recent = existing.timestamps.filter((t) => nowMs - t <= FAILURE_WINDOW_MS);
  recent.push(nowMs);
  const killed = existing.killed || recent.length >= KILL_THRESHOLD;
  circuitRegistry.set(artId, { timestamps: recent, killed });
  return killed;
}

export function isArtBoundaryKilled(artId: string): boolean {
  return circuitRegistry.get(artId)?.killed ?? false;
}

export function resetArtErrorCircuitBreaker(): void {
  circuitRegistry.clear();
}

export interface ArtErrorBoundaryProps {
  artId: string;
  width?: number | string;
  height?: number | string;
  className?: string;
  rounded?: 'none' | 'control' | 'card' | 'full';
  silent?: boolean;
  children: ReactNode;
}

interface ArtErrorBoundaryState {
  hasError: boolean;
}

const ROUNDED_CLASS: Record<NonNullable<ArtErrorBoundaryProps['rounded']>, string> = {
  none: '',
  control: 'rounded-[var(--radius-control)]',
  card: 'rounded-[var(--radius-card)]',
  full: 'rounded-full',
};

export class ArtErrorBoundary extends Component<
  ArtErrorBoundaryProps,
  ArtErrorBoundaryState
> {
  state: ArtErrorBoundaryState = {
    hasError: isArtBoundaryKilled(this.props.artId),
  };

  static getDerivedStateFromError(): ArtErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const killed = recordArtBoundaryFailure(this.props.artId);
    const msg = error?.message || 'Bilinmeyen çizim hatası';
    const stackPreview = info?.componentStack?.trim().split('\n')[0];
    logDiagnostic(
      'art',
      'error',
      `Suluboya bileşeni (${this.props.artId}) yedek kağıt görünümüne geçti.${
        killed ? ' (Devre kesici etkin)' : ''
      }`,
      stackPreview ? `${msg} · ${stackPreview}` : msg
    );
  }

  render(): ReactNode {
    if (this.state.hasError || isArtBoundaryKilled(this.props.artId)) {
      if (this.props.silent) {
        return null;
      }
      const {
        width,
        height,
        className = '',
        rounded = 'card',
      } = this.props;
      const inlineStyle: Record<string, string | number> = {
        backgroundImage:
          'radial-gradient(ellipse at 50% 45%, var(--paper-parchment) 0%, var(--paper-wash) 58%, transparent 100%)',
      };
      if (width !== undefined) {
        inlineStyle.width = typeof width === 'number' ? `${width}px` : width;
      }
      if (height !== undefined) {
        inlineStyle.height = typeof height === 'number' ? `${height}px` : height;
      }

      return (
        <div
          aria-hidden="true"
          data-art-fallback={this.props.artId}
          className={`pointer-events-none select-none opacity-75 ${ROUNDED_CLASS[rounded]} ${className}`}
          style={inlineStyle}
        />
      );
    }

    return this.props.children;
  }
}
