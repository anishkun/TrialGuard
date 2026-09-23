import FingerprintJS, { type Agent } from '@fingerprintjs/fingerprintjs';
import { load as loadBotd } from '@fingerprintjs/botd';

type BotDetector = Awaited<ReturnType<typeof loadBotd>>;

/**
 * Only the components the server's `fp1` composite uses are sent (data minimisation; must match
 * FINGERPRINT_V1_COMPONENTS in packages/enrichment/src/device.ts — a test enforces it). Screen
 * resolution, storage flags and other volatile or unused components never leave the browser.
 */
export const SENT_COMPONENTS = [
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

export interface CollectedSignals {
  fingerprintComponents: Record<string, { value: unknown }>;
  automationMarkers: {
    webdriver?: boolean;
    plugins_length?: number;
    languages_length?: number;
    bot_detected?: boolean;
  };
}

// Both libraries default to an "installation statistics" request to a third-party CDN
// (m1.openfpcdn.io). TrialGuard never lets a customer's signup page talk to a party that is not in
// our sub-processor list, so monitoring is always off.
let fpAgent: Promise<Agent> | null = null;
let botd: Promise<BotDetector> | null = null;

export function preload(): void {
  fpAgent ??= FingerprintJS.load({ monitoring: false });
  botd ??= loadBotd({ monitoring: false });
}

export async function collect(): Promise<CollectedSignals> {
  preload();
  const [fp, bot] = await Promise.allSettled([fpAgent!.then((a) => a.get()), botd!.then((b) => b.detect())]);

  const fingerprintComponents: Record<string, { value: unknown }> = {};
  if (fp.status === 'fulfilled') {
    const components = fp.value.components as Record<string, { value?: unknown; error?: unknown }>;
    for (const name of SENT_COMPONENTS) {
      const c = components[name];
      // Errored components are dropped: an error message is not a stable device property.
      if (c && 'value' in c && c.value !== undefined) fingerprintComponents[name] = { value: c.value };
    }
  }

  const nav = navigator as Navigator & { webdriver?: boolean };
  return {
    fingerprintComponents,
    automationMarkers: {
      ...(typeof nav.webdriver === 'boolean' && { webdriver: nav.webdriver }),
      ...(nav.plugins && { plugins_length: nav.plugins.length }),
      ...(nav.languages && { languages_length: nav.languages.length }),
      ...(bot.status === 'fulfilled' && { bot_detected: bot.value.bot }),
    },
  };
}
