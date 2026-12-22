export interface Settings {
  enabled: boolean;
  restoreRightClick: boolean;
  restoreSelection: boolean;
  unblurVideos: boolean;
  antiShield: boolean;
  absoluteForce: boolean;
  bypassModifierKey: boolean;
  disabledDomains: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  restoreRightClick: true,
  restoreSelection: true,
  unblurVideos: false,
  antiShield: true,
  absoluteForce: false, // Default to false for reduced blast radius; opt-in escalation
  bypassModifierKey: true,
  disabledDomains: [],
};

const hostnameCache = new Map<string, string>();
const MAX_CACHE_SIZE = 5000;
const MAX_DOMAINS_COUNT = 500;
const MAX_HOSTNAME_LENGTH = 253;

// Underscores are not RFC 1123, but real subdomains use them.
const HOSTNAME_VALID_CHARS = /^[a-z0-9._-]+$/;

function stripProtocolAndPath(str: string): string {
  if (str.includes('://') || str.startsWith('//')) {
    try {
      const url = new URL(str.startsWith('//') ? `http:${str}` : str);
      return url.hostname;
    } catch {
      // Fallback to manual prefix and path stripping if URL constructor fails
      return str.replace(/^[a-z]+:\/\//, '').split('/')[0];
    }
  }
  return str.split('/')[0].split('?')[0].split('#')[0];
}

export function normalizeHostname(hostname: string): string {
  if (typeof hostname !== 'string') return '';
  const cached = hostnameCache.get(hostname);
  if (cached !== undefined) {
    return cached;
  }

  // Early DoS defense: cap maximum input length before string operations
  const input = hostname.length > 2048 ? hostname.slice(0, 2048) : hostname;

  // 1. Strip control characters and null bytes without regex control chars
  let clean = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.codePointAt(i) ?? 0;
    if (code > 31 && code !== 127) {
      clean += input[i];
    }
  }
  clean = clean.trim().toLowerCase();

  // 2. If a full URL or protocol-relative string is passed, extract hostname
  clean = stripProtocolAndPath(clean);

  // 3. Strip user credentials (userInfo) if present (e.g. user:pass@host)
  if (clean.includes('@')) {
    clean = clean.slice(clean.lastIndexOf('@') + 1);
  }

  // 4. Strip port if present (e.g. host:8080)
  clean = clean.replace(/:\d+$/, '');

  // 5. Strip www., leading dots, and wildcard prefixes without backtracking
  clean = clean.slice(0, MAX_HOSTNAME_LENGTH).replace(/^(\*\.|\.+|www\.)+/, '');
  while (clean.endsWith('.')) {
    clean = clean.slice(0, -1);
  }

  // 6. Validate DNS characters (RFC 1123 compliant: a-z, 0-9, hyphens, dots)
  if (
    !clean ||
    !HOSTNAME_VALID_CHARS.test(clean) ||
    clean.startsWith('.') ||
    clean.includes('..')
  ) {
    clean = '';
  }

  if (hostnameCache.size >= MAX_CACHE_SIZE) {
    hostnameCache.clear();
  }
  hostnameCache.set(hostname, clean);

  return clean;
}

export function validateSettings(raw: unknown): Settings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SETTINGS };
  }

  const obj = raw as Record<string, unknown>;

  const getOwnProperty = (key: string): unknown => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return undefined;
    }
    return Object.hasOwn(obj, key) ? obj[key] : undefined;
  };

  const sanitizeBool = (key: string, fallback: boolean): boolean => {
    const val = getOwnProperty(key);
    return typeof val === 'boolean' ? val : fallback;
  };

  const sanitizeDomains = (val: unknown): string[] => {
    if (!Array.isArray(val)) return [];
    const validDomains = new Set<string>();
    for (const item of val) {
      if (validDomains.size >= MAX_DOMAINS_COUNT) break;
      if (
        typeof item === 'string' &&
        item.length > 0 &&
        item.length <= MAX_HOSTNAME_LENGTH
      ) {
        const norm = normalizeHostname(item);
        if (norm) validDomains.add(norm);
      }
    }
    return Array.from(validDomains);
  };

  return {
    enabled: sanitizeBool('enabled', DEFAULT_SETTINGS.enabled),
    restoreRightClick: sanitizeBool(
      'restoreRightClick',
      DEFAULT_SETTINGS.restoreRightClick,
    ),
    restoreSelection: sanitizeBool(
      'restoreSelection',
      DEFAULT_SETTINGS.restoreSelection,
    ),
    unblurVideos: sanitizeBool('unblurVideos', DEFAULT_SETTINGS.unblurVideos),
    antiShield: sanitizeBool('antiShield', DEFAULT_SETTINGS.antiShield),
    absoluteForce: sanitizeBool(
      'absoluteForce',
      DEFAULT_SETTINGS.absoluteForce,
    ),
    bypassModifierKey: sanitizeBool(
      'bypassModifierKey',
      DEFAULT_SETTINGS.bypassModifierKey,
    ),
    disabledDomains: sanitizeDomains(getOwnProperty('disabledDomains')),
  };
}

export function isDomainDisabled(
  hostname: string,
  disabledDomains: string[],
): boolean {
  if (
    !hostname ||
    !disabledDomains ||
    !Array.isArray(disabledDomains) ||
    disabledDomains.length === 0
  ) {
    return false;
  }

  const host = normalizeHostname(hostname);
  if (!host) return false;

  for (const disabled of disabledDomains) {
    if (typeof disabled !== 'string' || !disabled) continue;
    const normDisabled = normalizeHostname(disabled);
    if (
      normDisabled &&
      (normDisabled === host || host.endsWith(`.${normDisabled}`))
    ) {
      return true;
    }
  }

  return false;
}

export function effectiveSettings(
  settings: Settings,
  hostname: string,
): Settings {
  const validated = validateSettings(settings);
  return {
    ...validated,
    enabled:
      validated.enabled !== false &&
      !isDomainDisabled(hostname, validated.disabledDomains),
  };
}
