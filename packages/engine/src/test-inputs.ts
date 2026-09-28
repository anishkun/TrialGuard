/**
 * Documented test inputs (FR-7.4). With a test key, an email at {@link TEST_EMAIL_DOMAIN} is
 * scored from the fixed signals below instead of live enrichment, linkage and velocity, so the
 * score is the same on every call. The engine still runs, so the reasons, points and gate are
 * real. With a live key the domain is nothing special (`.test` is reserved; RFC 2606).
 *
 * The docs table is generated from this list, so it cannot drift from what the API returns.
 */
import type { Action } from './decide.ts';
import type { Signals } from './types.ts';

export const TEST_EMAIL_DOMAIN = 'trialguard.test';

export interface TestInput {
  /** The local part: `<name>@trialguard.test`, optionally with a `+tag` to keep emails unique. */
  name: string;
  description: string;
  /** What the input demonstrates under default settings; asserted by the engine tests. */
  action: Action;
  signals: Signals;
}

type Overrides = { [K in keyof Signals]?: Partial<Signals[K]> };

/** A human on an established corporate domain, with the SDK. */
function human(o: Overrides = {}): Signals {
  return {
    email: { disposable: false, freeProvider: false, mxValid: true, domainAgeDays: 3650, plusAlias: false, sequentialMatch: false, allowlisted: false, ...o.email },
    network: { tor: false, datacenter: false, vpnProxy: false, asnShared: false, geoTzMismatch: false, allowlisted: false, ...o.network },
    device: { sdkPresent: true, headless: false, uaPlatformMismatch: false, storageBlocked: false, idConflict: false, ...o.device },
    behaviour: {
      tokenExpired: false,
      tokenReplay: false,
      tokenInvalid: false,
      tokenIpMismatch: false,
      tokenUaMismatch: false,
      timeToSubmitMs: 14_000,
      interaction: true,
      ...o.behaviour,
    },
    velocity: { device24h: 1, ip1h: 1, subnet24h: 1, emailDomain1h: 1, ...o.velocity },
  };
}

const free = { freeProvider: true, domainAgeDays: null };
const noSdk: Overrides = {
  device: { sdkPresent: false, headless: null, uaPlatformMismatch: null, storageBlocked: null },
  behaviour: { timeToSubmitMs: null, interaction: null },
};

export const TEST_INPUTS: readonly TestInput[] = [
  { name: 'allow', description: 'A person on an established company domain, with the browser SDK.', action: 'allow', signals: human() },
  { name: 'free', description: 'A person on a free email provider, with the browser SDK.', action: 'allow', signals: human({ email: free }) },
  {
    name: 'no-sdk',
    description: 'The browser SDK did not run: a server-only integration or a blocked script.',
    action: 'allow',
    signals: human({ ...noSdk, email: free }),
  },
  {
    name: 'disposable',
    description: 'A disposable email address, otherwise ordinary.',
    action: 'allow',
    signals: human({ email: { disposable: true, domainAgeDays: null } }),
  },
  {
    name: 'verify',
    description: 'A disposable email address behind a commercial VPN.',
    action: 'verify',
    signals: human({ email: { disposable: true, domainAgeDays: null }, network: { vpnProxy: true } }),
  },
  {
    name: 'gated',
    description: 'Everything looks bad but nothing shows a repeat visit, so the linkage gate caps the score.',
    action: 'verify',
    signals: human({ email: { disposable: true, domainAgeDays: null }, network: { tor: true }, device: { storageBlocked: true }, behaviour: { timeToSubmitMs: 900 } }),
  },
  {
    name: 'velocity',
    description: 'The fifth signup within the hour from this device and IP address, behind a VPN.',
    action: 'verify',
    signals: human({ email: free, network: { vpnProxy: true }, velocity: { device24h: 5, ip1h: 5 } }),
  },
  {
    name: 'replay',
    description: 'A client token that an earlier evaluation already used.',
    action: 'verify',
    signals: human({ email: free, behaviour: { tokenReplay: true } }),
  },
  {
    name: 'restrict',
    description: 'A headless browser on a hosting provider, submitting instantly with a disposable email.',
    action: 'restrict',
    signals: human({
      email: { disposable: true, domainAgeDays: null },
      network: { datacenter: true },
      device: { headless: true },
      behaviour: { timeToSubmitMs: 400, interaction: false },
    }),
  },
];

/**
 * The test input an email selects, `undefined` for any other domain, or `null` for an unknown
 * name at the test domain (so a typo is an error, not a silently ordinary score).
 */
export function testInputFor(email: string): TestInput | null | undefined {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at <= 0 || e.slice(at + 1).replace(/\.$/, '') !== TEST_EMAIL_DOMAIN) return undefined;
  const name = e.slice(0, at).split('+', 1)[0];
  return TEST_INPUTS.find((t) => t.name === name) ?? null;
}
