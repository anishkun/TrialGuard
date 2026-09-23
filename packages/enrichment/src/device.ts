import { createHash } from 'node:crypto';
import ct from 'countries-and-timezones';
import UAParser from 'ua-parser-js';

/**
 * Fingerprint composite, version 1. Only components that are stable for one browser on one
 * device go in: screen resolution (external monitors), storage quota (incognito) and anything
 * volatile stay out. Changing this list changes every hash — bump the version prefix.
 */
export const FINGERPRINT_V1_COMPONENTS = [
  'canvas',
  'webGlBasics',
  'audio',
  'fonts',
  'timezone',
  'languages',
  'platform',
  'hardwareConcurrency',
  'deviceMemory',
  'touchSupport',
  'colorDepth',
  'colorGamut',
  'math',
] as const;

/**
 * Composite fingerprint over the stable component subset. The raw components are discarded by
 * the caller after this (docs/legal/data-inventory.md). Returns `null` if too few components
 * arrived to be meaningful.
 */
export function fingerprintComposite(components: Record<string, unknown>): string | null {
  const picked: Record<string, unknown> = {};
  for (const key of FINGERPRINT_V1_COMPONENTS) {
    const value = unwrap(components[key]);
    if (value !== undefined && value !== null) picked[key] = value;
  }
  if (Object.keys(picked).length < 5) return null;
  return `fp1:${createHash('sha256').update(canonicalJson(picked)).digest('base64url')}`;
}

/** FingerprintJS components arrive as `{ value, duration }`; accept bare values too. */
function unwrap(c: unknown): unknown {
  if (c && typeof c === 'object' && 'value' in c) return (c as { value: unknown }).value;
  return c;
}

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export interface AutomationMarkers {
  webdriver?: boolean;
  /** BotD verdict from the SDK. */
  botdBot?: boolean;
  pluginsLength?: number;
  languagesLength?: number;
}

/** Known software-renderer strings of headless / virtualised browsers (§9.7). */
const HEADLESS_RENDERERS = /swiftshader|llvmpipe|mesa offscreen|software rasterizer/i;
const HEADLESS_UA = /headlesschrome|phantomjs|slimerjs|electron\/|puppeteer|playwright/i;

/**
 * DEVICE_HEADLESS input. The SDK is untrusted, so spoofed markers can only *remove* evidence;
 * the UA check also works server-side without the SDK.
 */
export function isHeadless(input: { userAgent?: string | null; markers?: AutomationMarkers | null; webglRenderer?: string | null }): boolean | null {
  if (input.userAgent && HEADLESS_UA.test(input.userAgent)) return true;
  if (!input.markers) return input.userAgent ? false : null;
  const m = input.markers;
  if (m.webdriver === true || m.botdBot === true) return true;
  if (input.webglRenderer && HEADLESS_RENDERERS.test(input.webglRenderer)) return true;
  if (m.languagesLength === 0) return true;
  return false;
}

type OsFamily = 'windows' | 'mac' | 'linux' | 'android' | 'ios' | 'chromeos';

/** Pairs that legitimately disagree: Android reports "Linux arm…", iPadOS reports "MacIntel". */
const COMPATIBLE: ReadonlyArray<readonly [OsFamily, OsFamily]> = [
  ['android', 'linux'],
  ['chromeos', 'linux'],
  ['ios', 'mac'],
];

function familyFromUa(ua: string): OsFamily | null {
  const name = new UAParser(ua).getOS().name?.toLowerCase() ?? '';
  if (name.includes('windows')) return 'windows';
  if (name.includes('mac')) return 'mac';
  if (name.includes('ios')) return 'ios';
  if (name.includes('android')) return 'android';
  if (name.includes('chrom')) return 'chromeos';
  if (/linux|ubuntu|debian|fedora|arch/.test(name)) return 'linux';
  return null;
}

function familyFromPlatform(platform: string): OsFamily | null {
  const p = platform.toLowerCase();
  if (p.startsWith('win')) return 'windows';
  if (p.startsWith('mac')) return 'mac';
  if (/iphone|ipad|ipod|^ios/.test(p)) return 'ios';
  if (p.includes('android')) return 'android';
  if (p.includes('cros') || p.includes('chrome os')) return 'chromeos';
  if (p.includes('linux')) return 'linux';
  return null;
}

/** DEVICE_UA_PLATFORM_MISMATCH input: `null` unless both sides are recognisable. */
export function uaPlatformMismatch(userAgent: string | null | undefined, platform: string | null | undefined): boolean | null {
  if (!userAgent || !platform) return null;
  const a = familyFromUa(userAgent);
  const b = familyFromPlatform(platform);
  if (!a || !b) return null;
  if (a === b) return false;
  return !COMPATIBLE.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
}

/**
 * IP_GEO_TZ_MISMATCH input: does the IP's country use the browser's timezone at all?
 * `null` when either is unknown or the zone is not country-specific (UTC, Etc/*).
 */
export function geoTzMismatch(ipCountry: string | null | undefined, timezone: string | null | undefined): boolean | null {
  if (!ipCountry || !timezone) return null;
  const countries = ct.getCountriesForTimezone(timezone, { deprecated: true }) ?? [];
  if (countries.length === 0) return null;
  return !countries.some((c) => c.id === ipCountry.toUpperCase());
}
