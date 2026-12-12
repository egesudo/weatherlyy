export interface FeatureFlags {
  readonly themeV2: boolean;
  readonly ambientV2: boolean;
  readonly scrubV2: boolean;
  readonly artV2: boolean;
}

export type FeatureFlagKey = keyof FeatureFlags;

export const KILL_SWITCH_STORAGE_KEY = 'alder_flags_off';

const DEFAULT_FLAGS: FeatureFlags = {
  themeV2: true,
  ambientV2: true,
  scrubV2: true,
  artV2: true,
};

const VALID_FLAG_KEYS = new Set<FeatureFlagKey>([
  'themeV2',
  'ambientV2',
  'scrubV2',
  'artV2',
]);

function isValidFlagKey(key: string): key is FeatureFlagKey {
  return VALID_FLAG_KEYS.has(key as FeatureFlagKey);
}

export function readFlagKillSwitch(storage?: Pick<Storage, 'getItem'> | null): string | null {
  try {
    const target =
      storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!target || typeof target.getItem !== 'function') return null;
    return target.getItem(KILL_SWITCH_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function parseFlagsFromSearch(
  search: string,
  killSwitchRaw?: string | null
): FeatureFlags {
  const next: Record<FeatureFlagKey, boolean> = { ...DEFAULT_FLAGS };

  try {
    if (search) {
      const params = new URLSearchParams(search);
      const raw = params.get('flags');
      if (raw) {
        for (const token of raw.split(',')) {
          const item = token.trim();
          if (!item) continue;
          if (item.startsWith('-')) {
            const key = item.slice(1).trim();
            if (isValidFlagKey(key)) {
              next[key] = false;
            }
          } else if (isValidFlagKey(item)) {
            next[item] = true;
          }
        }
      }
    }
  } catch {
    // Fall back safely to defaults on malformed query strings
  }

  try {
    if (killSwitchRaw) {
      for (const token of killSwitchRaw.split(',')) {
        const cleaned = token.trim().replace(/^-/, '').trim();
        if (isValidFlagKey(cleaned)) {
          next[cleaned] = false;
        }
      }
    }
  } catch {
    // Ignore malformed kill-switch strings
  }

  return Object.freeze(next);
}

export const FLAGS: FeatureFlags = (() => {
  try {
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const killSwitch =
      typeof window !== 'undefined' ? readFlagKillSwitch() : null;
    return parseFlagsFromSearch(search, killSwitch);
  } catch {
    return Object.freeze({ ...DEFAULT_FLAGS });
  }
})();
