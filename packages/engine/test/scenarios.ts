/**
 * The worked scenarios of docs/07-risk-engine-rules.md §7.3, as fixtures.
 *
 * "Expected" is what the product *should* do. If the rules produce something else, the rules
 * are wrong, not the expectation — change a fixture only together with §7.3.
 */
import type { Action } from '../src/decide.ts';
import type { ReasonCode } from '../src/codes.ts';
import type { Link, Signals } from '../src/types.ts';

export interface Scenario {
  id: string;
  title: string;
  signals: Signals;
  links?: Link[];
  expected: {
    score: number;
    action: Action;
    /** Every reason that must fire, with its points. No other reason may fire. */
    reasons: Partial<Record<ReasonCode, number>>;
  };
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? Partial<T[K]> : T[K] };

/** A plain, honest signup: established non-free domain of unknown age, SDK ran, human timing. */
export function signals(overrides: DeepPartial<Signals> = {}): Signals {
  return {
    email: {
      disposable: false,
      freeProvider: false,
      mxValid: true,
      domainAgeDays: null,
      plusAlias: false,
      sequentialMatch: false,
      allowlisted: false,
      ...overrides.email,
    },
    network: {
      tor: false,
      datacenter: false,
      vpnProxy: false,
      asnShared: false,
      geoTzMismatch: false,
      allowlisted: false,
      ...overrides.network,
    },
    device: {
      sdkPresent: true,
      headless: false,
      uaPlatformMismatch: false,
      storageBlocked: false,
      idConflict: false,
      ...overrides.device,
    },
    behaviour: {
      tokenExpired: false,
      tokenReplay: false,
      tokenInvalid: false,
      tokenIpMismatch: false,
      tokenUaMismatch: false,
      timeToSubmitMs: 25_000,
      interaction: true,
      ...overrides.behaviour,
    },
    velocity: { device24h: 1, ip1h: 1, subnet24h: 1, emailDomain1h: 1, ...overrides.velocity },
  };
}

const gmail = { freeProvider: true } as const;
const corporate = { domainAgeDays: 4_000 } as const;
const noSdk = {
  device: { sdkPresent: false, headless: null, uaPlatformMismatch: null, storageBlocked: null },
  behaviour: { timeToSubmitMs: null, interaction: null },
} as const;

export const scenarios: Scenario[] = [
  {
    id: 'S1',
    title: 'Corporate first-timer',
    signals: signals({ email: corporate }),
    expected: { score: 0, action: 'allow', reasons: { EMAIL_CORPORATE: -10 } },
  },
  {
    id: 'S2',
    title: 'Student on campus wifi — shared network must not flag',
    signals: signals({ email: gmail, network: { asnShared: true } }),
    links: [{ signupId: 'sg_OTHERSTUDENT', status: 'trial_expired', matchedOn: ['ip_ua'] }],
    expected: {
      score: 12,
      action: 'allow',
      reasons: { EMAIL_FREE_PROVIDER: 5, IP_ASN_SHARED: 0, LINK_IP_UA_EXPIRED_TRIAL: 7 },
    },
  },
  {
    id: 'S3',
    title: 'Privacy-conscious VPN user',
    signals: signals({ email: gmail, network: { vpnProxy: true } }),
    expected: { score: 20, action: 'allow', reasons: { EMAIL_FREE_PROVIDER: 5, IP_VPN_PROXY: 15 } },
  },
  {
    id: 'S4',
    title: 'Gmail plus-alias trial cycler',
    signals: signals({ email: { ...gmail, plusAlias: true } }),
    links: [{ signupId: 'sg_ALICE00001', status: 'trial_expired', matchedOn: ['email_normalized', 'device_id', 'fingerprint', 'ip_ua'] }],
    expected: {
      score: 95,
      action: 'restrict',
      reasons: {
        LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL: 50,
        LINK_DEVICE_ID_EXPIRED_TRIAL: 45,
        LINK_FINGERPRINT_EXPIRED_TRIAL: 0,
        LINK_DEVICE_BOTH: 10,
        LINK_IP_UA_EXPIRED_TRIAL: 15,
        LINK_MULTI_CATEGORY: 15,
        LINK_IDENTITY_GRADE: 15,
        EMAIL_PLUS_ALIAS: 10,
        EMAIL_FREE_PROVIDER: 5,
      },
    },
  },
  {
    id: 'S5',
    title: 'Disposable email, fresh everything — suspicious, not repeat: verify',
    signals: signals({ email: { disposable: true }, network: { vpnProxy: true }, device: { storageBlocked: true } }),
    expected: {
      score: 60,
      action: 'verify',
      reasons: { EMAIL_DISPOSABLE: 40, IP_VPN_PROXY: 15, DEVICE_STORAGE_BLOCKED: 5 },
    },
  },
  {
    id: 'S6',
    title: 'Same device, new provider',
    signals: signals({ email: gmail }),
    links: [{ signupId: 'sg_PRIOR00006', status: 'trial_expired', matchedOn: ['device_id', 'fingerprint', 'ip_ua'] }],
    expected: {
      score: 85,
      action: 'restrict',
      reasons: {
        LINK_DEVICE_ID_EXPIRED_TRIAL: 45,
        LINK_FINGERPRINT_EXPIRED_TRIAL: 0,
        LINK_DEVICE_BOTH: 10,
        LINK_IP_UA_EXPIRED_TRIAL: 15,
        LINK_MULTI_CATEGORY: 15,
        EMAIL_FREE_PROVIDER: 5,
      },
    },
  },
  {
    id: 'S7',
    title: 'Existing customer, second workspace — paying customers are never flagged',
    signals: signals({ email: gmail }),
    links: [{ signupId: 'sg_PAYING0007', status: 'converted_to_paid', matchedOn: ['email_normalized', 'device_id', 'fingerprint'] }],
    expected: { score: 0, action: 'allow', reasons: { LINK_TO_PAYING_ACCOUNT: -20, EMAIL_FREE_PROVIDER: 5 } },
  },
  {
    id: 'S8',
    title: 'Shared family laptop — genuinely ambiguous: verify, not restrict',
    signals: signals({ email: gmail }),
    links: [{ signupId: 'sg_SIBLING008', status: 'trial_expired', matchedOn: ['device_id', 'fingerprint'] }],
    expected: {
      score: 60,
      action: 'verify',
      reasons: {
        LINK_DEVICE_ID_EXPIRED_TRIAL: 45,
        LINK_FINGERPRINT_EXPIRED_TRIAL: 0,
        LINK_DEVICE_BOTH: 10,
        EMAIL_FREE_PROVIDER: 5,
      },
    },
  },
  {
    id: 'S9',
    title: 'Serial abuser, third round',
    signals: signals({
      email: { disposable: true },
      network: { datacenter: true },
      device: { headless: true },
      behaviour: { timeToSubmitMs: 800, interaction: false },
    }),
    links: [
      { signupId: 'sg_ROUND00001', status: 'trial_expired', matchedOn: ['fingerprint'] },
      { signupId: 'sg_ROUND00002', status: 'trial_expired', matchedOn: ['fingerprint'] },
    ],
    expected: {
      score: 100,
      action: 'restrict',
      reasons: {
        EMAIL_DISPOSABLE: 40,
        IP_DATACENTER: 20,
        DEVICE_HEADLESS: 30,
        BEHAVIOUR_FAST_SUBMIT: 15,
        BEHAVIOUR_NO_INTERACTION: 10,
        LINK_FINGERPRINT_EXPIRED_TRIAL: 30,
        LINK_COUNT_3PLUS: 20,
      },
    },
  },
  {
    id: 'S10',
    title: 'Mobile CGNAT',
    signals: signals({ email: gmail, network: { asnShared: true } }),
    links: [{ signupId: 'sg_CARRIER010', status: 'trial_expired', matchedOn: ['ip_ua'] }],
    expected: {
      score: 12,
      action: 'allow',
      reasons: { EMAIL_FREE_PROVIDER: 5, IP_ASN_SHARED: 0, LINK_IP_UA_EXPIRED_TRIAL: 7 },
    },
  },
  {
    id: 'S11',
    title: 'Coworking space — IP+UA alone is never enough',
    signals: signals({ email: gmail }),
    links: [{ signupId: 'sg_FOUNDER011', status: 'trial_expired', matchedOn: ['ip_ua'] }],
    expected: { score: 20, action: 'allow', reasons: { EMAIL_FREE_PROVIDER: 5, LINK_IP_UA_EXPIRED_TRIAL: 15 } },
  },
  {
    id: 'S12',
    title: 'Previously cleared false positive — feedback is respected',
    signals: signals({ email: gmail }),
    links: [{ signupId: 'sg_CLEARED012', status: 'confirmed_legit', matchedOn: ['device_id', 'fingerprint', 'ip_ua'] }],
    expected: { score: 5, action: 'allow', reasons: { EMAIL_FREE_PROVIDER: 5 } },
  },
  {
    id: 'S13',
    title: 'Sequential local parts — probable, not certain: verify',
    signals: signals({ email: { ...gmail, sequentialMatch: true } }),
    links: [{ signupId: 'sg_JOHNDOE001', status: 'trial_expired', matchedOn: ['device_id'] }],
    expected: {
      score: 65,
      action: 'verify',
      reasons: { LINK_DEVICE_ID_EXPIRED_TRIAL: 45, EMAIL_PATTERN_SEQUENTIAL: 15, EMAIL_FREE_PROVIDER: 5 },
    },
  },
  {
    id: 'S14',
    title: 'Server-only integration — missing SDK never hurts honest users on its own',
    signals: signals({ email: corporate, ...noSdk }),
    expected: { score: 0, action: 'allow', reasons: { DEVICE_SDK_ABSENT: 10, EMAIL_CORPORATE: -10 } },
  },
  {
    id: 'S15',
    title: 'Token replay attack',
    signals: signals({ email: { disposable: true }, behaviour: { tokenReplay: true, tokenIpMismatch: true } }),
    expected: {
      score: 90,
      action: 'restrict',
      reasons: { BEHAVIOUR_TOKEN_REPLAY: 50, BEHAVIOUR_TOKEN_IP_MISMATCH: 15, EMAIL_DISPOSABLE: 40 },
    },
  },
  {
    id: 'S16',
    title: 'Payment fingerprint match on a card-required trial',
    signals: signals({ email: gmail, network: { vpnProxy: true } }),
    links: [{ signupId: 'sg_CARD000016', status: 'trial_expired', matchedOn: ['payment_fingerprint'] }],
    expected: {
      score: 85,
      action: 'restrict',
      reasons: {
        LINK_PAYMENT_FINGERPRINT_EXPIRED_TRIAL: 50,
        LINK_IDENTITY_GRADE: 15,
        IP_VPN_PROXY: 15,
        EMAIL_FREE_PROVIDER: 5,
      },
    },
  },
  // S17 (shadow mode) is a decision-layer scenario; see engine.test.ts.
  {
    id: 'S18',
    title: 'Account farmer, fresh Gmails — the hole velocity closes',
    signals: signals({ email: gmail, velocity: { device24h: 5, ip1h: 5 } }),
    links: ['sg_FARM000001', 'sg_FARM000002', 'sg_FARM000003', 'sg_FARM000004'].map(
      (signupId): Link => ({ signupId, status: 'trial_active', matchedOn: ['device_id', 'fingerprint', 'ip_ua'] }),
    ),
    expected: {
      score: 86,
      action: 'restrict',
      reasons: {
        VELOCITY_DEVICE_24H: 35,
        VELOCITY_IP_1H: 20,
        LINK_DEVICE_ID_EXPIRED_TRIAL: 22,
        LINK_FINGERPRINT_EXPIRED_TRIAL: 0,
        LINK_DEVICE_BOTH: 5,
        LINK_IP_UA_EXPIRED_TRIAL: 7,
        LINK_MULTI_CATEGORY: 7,
        EMAIL_FREE_PROVIDER: 5,
      },
    },
  },
  {
    id: 'S19',
    title: 'Conference wifi — IP velocity alone must never restrict',
    signals: signals({ email: gmail, velocity: { ip1h: 6 } }),
    expected: { score: 25, action: 'allow', reasons: { VELOCITY_IP_1H: 20, EMAIL_FREE_PROVIDER: 5 } },
  },
];
