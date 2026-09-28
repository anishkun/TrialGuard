import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { stringify, parse } from 'yaml';
import { actionForScore, decide, defaultRuleset, evaluate, parseRuleset, REASON_CODES, rulesetByVersion, TEST_INPUTS, testInputFor, type Reason } from '../src/index.ts';
import { INFORMATIONAL_CODES } from '../src/codes.ts';
import { scenarios, signals } from './scenarios.ts';

const defaults = defaultRuleset.thresholds;

function reasonMap(reasons: Reason[]): Record<string, number> {
  return Object.fromEntries(reasons.map((r) => [r.code, r.points]));
}

describe('§7.3 worked scenarios', () => {
  it.each(scenarios.map((s) => [`${s.id} ${s.title}`, s] as const))('%s', (_name, s) => {
    const result = evaluate({ signals: s.signals, links: s.links });
    expect(reasonMap(result.reasons)).toEqual(s.expected.reasons);
    expect(result.score).toBe(s.expected.score);
    expect(actionForScore(result.score, defaults)).toBe(s.expected.action);
    expect(result.rulesetVersion).toBe('2026-09-23.1');
  });

  it('S17 shadow mode: action is allow, recommended_action carries the real decision', () => {
    const s4 = scenarios.find((s) => s.id === 'S4')!;
    const { score } = evaluate({ signals: s4.signals, links: s4.links });
    expect(decide({ score, thresholds: defaults, shadowMode: true, enforcementEnabled: true })).toEqual({
      action: 'allow',
      recommendedAction: 'restrict',
      shadowMode: true,
    });
  });

  it('S18 without velocity would be allowed — velocity is what closes the hole', () => {
    const s18 = scenarios.find((s) => s.id === 'S18')!;
    const noVelocity = { ...s18.signals, velocity: { device24h: null, ip1h: null, subnet24h: null, emailDomain1h: null } };
    const result = evaluate({ signals: noVelocity, links: s18.links });
    expect(actionForScore(result.score, defaults)).toBe('allow');
  });
});

describe('linkage gate', () => {
  it('caps static-only evidence at 65 (verify, never restrict)', () => {
    const result = evaluate({
      signals: signals({
        email: { disposable: true },
        network: { tor: true, datacenter: true },
        device: { uaPlatformMismatch: true },
        behaviour: { timeToSubmitMs: 900, interaction: false },
      }),
    });
    expect(result.raw).toBe(40 + 30 + 15 + 25);
    expect(result.gateApplied).toBe(true);
    expect(result.score).toBe(65);
    expect(actionForScore(result.score, defaults)).toBe('verify');
  });

  it('is lifted by a hard rule (headless automation)', () => {
    const result = evaluate({
      signals: signals({ email: { disposable: true }, network: { tor: true }, device: { headless: true } }),
    });
    expect(result.gateApplied).toBe(false);
    expect(result.score).toBe(95);
  });

  it('is not lifted by linkage that scored zero (links to a confirmed-legit signup)', () => {
    const result = evaluate({
      signals: signals({ email: { disposable: true }, network: { tor: true }, device: { uaPlatformMismatch: true } }),
      links: [{ signupId: 'sg_LEGIT00001', status: 'confirmed_legit', matchedOn: ['device_id'] }],
    });
    expect(result.gateApplied).toBe(true);
    expect(result.score).toBe(65);
  });
});

describe('allow-lists', () => {
  it('email domain allow-list short-circuits to 0', () => {
    const result = evaluate({
      signals: signals({ email: { allowlisted: true, disposable: true } }),
      links: [{ signupId: 'sg_ANY0000001', status: 'trial_expired', matchedOn: ['email_normalized'] }],
    });
    expect(result.score).toBe(0);
    expect(reasonMap(result.reasons)).toEqual({ ALLOWLIST_EMAIL_DOMAIN: 0 });
  });

  it('IP allow-list zeroes IP rules, IP+UA linkage and IP velocity', () => {
    const result = evaluate({
      signals: signals({ network: { allowlisted: true, datacenter: true, vpnProxy: true }, velocity: { ip1h: 50, subnet24h: 50 } }),
      links: [{ signupId: 'sg_OFFICE0001', status: 'trial_expired', matchedOn: ['ip_ua'] }],
    });
    expect(reasonMap(result.reasons)).toEqual({ ALLOWLIST_IP_RANGE: 0 });
    expect(result.score).toBe(0);
  });
});

describe('link status weighting', () => {
  it('confirmed_abuse links count at full weight and earn the identity-grade bonus', () => {
    const result = evaluate({
      signals: signals(),
      links: [{ signupId: 'sg_ABUSE00001', status: 'confirmed_abuse', matchedOn: ['phone'] }],
    });
    expect(reasonMap(result.reasons)).toEqual({ LINK_PHONE_EXPIRED_TRIAL: 40, LINK_IDENTITY_GRADE: 15 });
  });

  it('trial_active links count half and never earn the identity-grade bonus', () => {
    const result = evaluate({
      signals: signals(),
      links: [{ signupId: 'sg_ACTIVE0001', status: 'trial_active', matchedOn: ['email_normalized'] }],
    });
    expect(reasonMap(result.reasons)).toEqual({ LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL: 25 });
  });

  it('uses the strongest link when one identifier matches several prior signups', () => {
    const result = evaluate({
      signals: signals(),
      links: [
        { signupId: 'sg_ACTIVE0001', status: 'trial_active', matchedOn: ['device_id'] },
        { signupId: 'sg_EXPIRED001', status: 'trial_expired', matchedOn: ['device_id'] },
      ],
    });
    const device = result.reasons.find((r) => r.code === 'LINK_DEVICE_ID_EXPIRED_TRIAL')!;
    expect(device.points).toBe(45);
    expect(device.details).toMatchObject({ linked_signup_id: 'sg_EXPIRED001' });
  });

  it('device id and fingerprint on different prior signups: larger one counts, no bonus', () => {
    const result = evaluate({
      signals: signals(),
      links: [
        { signupId: 'sg_A000000001', status: 'trial_active', matchedOn: ['device_id'] },
        { signupId: 'sg_B000000001', status: 'trial_expired', matchedOn: ['fingerprint'] },
      ],
    });
    expect(reasonMap(result.reasons)).toEqual({ LINK_FINGERPRINT_EXPIRED_TRIAL: 30, LINK_DEVICE_ID_EXPIRED_TRIAL: 0 });
  });
});

describe('unknown inputs never fire rules (NFR-1.2)', () => {
  it('null network, MX, age and velocity produce no reasons', () => {
    const result = evaluate({
      signals: signals({
        email: { mxValid: null, domainAgeDays: null },
        network: { tor: null, datacenter: null, vpnProxy: null, asnShared: null, geoTzMismatch: null },
        velocity: { device24h: null, ip1h: null, subnet24h: null, emailDomain1h: null },
      }),
    });
    expect(result.reasons).toEqual([]);
    expect(result.score).toBe(0);
  });

  it('timing rules do not fire when the SDK did not run', () => {
    const result = evaluate({
      signals: signals({ device: { sdkPresent: false }, behaviour: { timeToSubmitMs: 10, interaction: false } }),
    });
    expect(reasonMap(result.reasons)).toEqual({ DEVICE_SDK_ABSENT: 10 });
  });
});

describe('explainability (NFR-5.1)', () => {
  it('every reason has integer points and a message; category sums explain the raw score', () => {
    for (const s of scenarios) {
      const result = evaluate({ signals: s.signals, links: s.links });
      for (const r of result.reasons) {
        expect(Number.isInteger(r.points)).toBe(true);
        expect(r.message.length).toBeGreaterThan(0);
      }
      const categoryTotal = Object.values(result.categories).reduce((a, b) => a + b, 0);
      expect(categoryTotal).toBe(result.raw);
    }
  });

  it('reasons are ordered by absolute points, descending', () => {
    const s4 = scenarios.find((s) => s.id === 'S4')!;
    const pts = evaluate({ signals: s4.signals, links: s4.links }).reasons.map((r) => Math.abs(r.points));
    expect(pts).toEqual([...pts].sort((a, b) => b - a));
  });
});

describe('tenant settings', () => {
  it('point overrides apply (server-only tenant zeroes DEVICE_SDK_ABSENT)', () => {
    const result = evaluate({
      signals: signals({ device: { sdkPresent: false } }),
      settings: { pointOverrides: { DEVICE_SDK_ABSENT: 0 } },
    });
    expect(result.score).toBe(0);
    expect(result.reasons).toEqual([]); // switched off, not shown as a zero-point reason
  });

  it('velocity thresholds are per tenant', () => {
    const s = signals({ email: { freeProvider: true }, velocity: { ip1h: 6 } });
    expect(evaluate({ signals: s }).reasons.map((r) => r.code)).toContain('VELOCITY_IP_1H');
    expect(evaluate({ signals: s, settings: { velocity: { ip_1h: 50 } } }).reasons.map((r) => r.code)).not.toContain('VELOCITY_IP_1H');
  });
});

describe('decide()', () => {
  it('Free plan without enforcement behaves like shadow mode', () => {
    expect(decide({ score: 90, thresholds: defaults, shadowMode: false, enforcementEnabled: false })).toEqual({
      action: 'allow',
      recommendedAction: 'restrict',
      shadowMode: true,
    });
  });

  it('enforcing tenant gets the thresholded action', () => {
    expect(decide({ score: 50, thresholds: defaults, shadowMode: false, enforcementEnabled: true }).action).toBe('verify');
    expect(decide({ score: 49, thresholds: defaults, shadowMode: false, enforcementEnabled: true }).action).toBe('allow');
  });
});

describe('ruleset validation', () => {
  const yamlText = readFileSync(new URL('../ruleset/2026-09-23.1.yaml', import.meta.url), 'utf8');

  it('the current ruleset defines a weight for every scored rule', () => {
    const scored = REASON_CODES.filter((c) => !(INFORMATIONAL_CODES as readonly string[]).includes(c));
    for (const code of scored) expect(defaultRuleset.points, code).toHaveProperty(code);
  });

  it('rejects unknown rule codes and inverted thresholds', () => {
    const doc = parse(yamlText);
    doc.points.EMAIL_TYPO = 5;
    expect(() => parseRuleset(stringify(doc))).toThrow();
    const doc2 = parse(yamlText);
    doc2.thresholds = { verify: 90, restrict: 80 };
    expect(() => parseRuleset(stringify(doc2))).toThrow(/verify threshold/);
  });
});

describe('ruleset versions (NFR-6.2)', () => {
  it('a rule absent from an older version never fires when re-scoring under it', () => {
    const forged = signals({ email: { disposable: true }, behaviour: { tokenInvalid: true } });
    const old = evaluate({ signals: forged, ruleset: rulesetByVersion('2026-09-22.1') });
    expect(reasonMap(old.reasons)).toEqual({ EMAIL_DISPOSABLE: 40 });
    expect(old.rulesetVersion).toBe('2026-09-22.1');
  });

  it('S20 forged client token is scored as an attack, not rejected (current version)', () => {
    const result = evaluate({ signals: signals({ email: { disposable: true }, device: { sdkPresent: false }, behaviour: { tokenInvalid: true } }) });
    expect(reasonMap(result.reasons)).toEqual({ BEHAVIOUR_TOKEN_INVALID: 50, EMAIL_DISPOSABLE: 40, DEVICE_SDK_ABSENT: 10 });
    expect(result.gateApplied).toBe(false);
    expect(actionForScore(result.score, defaults)).toBe('restrict');
  });

  it('rejects unknown versions', () => {
    expect(() => rulesetByVersion('../../etc/passwd')).toThrow();
    expect(() => rulesetByVersion('2020-01-01.1')).toThrow();
  });
});

describe('embedded rulesets', () => {
  it('match ruleset/*.yaml exactly (run `pnpm embed-rulesets` after editing a ruleset)', async () => {
    const { readdirSync } = await import('node:fs');
    const { RULESET_SOURCES } = await import('../src/rulesets.generated.ts');
    const dir = new URL('../ruleset/', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.yaml'));
    expect(Object.keys(RULESET_SOURCES).sort()).toEqual(files.map((f) => f.replace(/\.yaml$/, '')).sort());
    // Line endings aside: a Windows checkout (core.autocrlf) has CRLF files, the embedded copy is LF.
    for (const f of files) expect(RULESET_SOURCES[f.replace(/\.yaml$/, '')]?.replace(/\r\n/g, '\n')).toBe(readFileSync(new URL(f, dir), 'utf8').replace(/\r\n/g, '\n'));
  });
});

describe('test-mode inputs (FR-7.4)', () => {
  it('each input produces the action it is documented to demonstrate', () => {
    for (const t of TEST_INPUTS) {
      expect(actionForScore(evaluate({ signals: t.signals }).score, defaults), t.name).toBe(t.action);
    }
  });

  it('cover allow, verify, restrict and the linkage gate', () => {
    const results = TEST_INPUTS.map((t) => ({ t, r: evaluate({ signals: t.signals }) }));
    expect(new Set(TEST_INPUTS.map((t) => t.action))).toEqual(new Set(['allow', 'verify', 'restrict']));
    expect(results.find(({ t }) => t.name === 'gated')!.r.gateApplied).toBe(true);
    expect(reasonMap(results.find(({ t }) => t.name === 'allow')!.r.reasons)).toEqual({ EMAIL_CORPORATE: -10 });
  });

  it('are selected by the local part at trialguard.test, with an optional +tag', () => {
    expect(testInputFor('restrict@trialguard.test')?.name).toBe('restrict');
    expect(testInputFor(' Verify+run-42@TrialGuard.test ')?.name).toBe('verify');
    expect(testInputFor('nope@trialguard.test')).toBeNull();
    expect(testInputFor('restrict@gmail.com')).toBeUndefined();
    expect(testInputFor('restrict@trialguard.test.evil.com')).toBeUndefined();
  });
});
