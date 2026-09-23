import Link from 'next/link';
import { notFound } from 'next/navigation';
import { setOutcomeAction } from '@/app/actions';
import { DeleteSignup } from '@/components/delete-signup';
import { ActionBadge, EvidenceTrack } from '@/components/evidence';
import { Button, Code, Section } from '@/components/ui';
import { requireContext } from '@/lib/context';
import { ACTION_LABEL, CATEGORY_COLOR, CATEGORY_LABEL, formatDate, formatDateTime, STATUS_LABEL } from '@/lib/format';
import { getSignup, type StoredReason } from '@/lib/queries';
import { getDb } from '@/lib/server';

export const metadata = { title: 'Signup' };

export default async function SignupDetail({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireContext();
  const s = await getSignup(getDb(), ctx.tenant, (await params).id);
  if (!s) notFound();

  const shadowed = s.shadowMode && s.recommendedAction !== s.action;
  const positive = s.reasons.filter((r) => r.points > 0).reduce((a, r) => a + r.points, 0);
  const afterCaps = Object.entries(s.categories).reduce((a, [, v]) => a + v, 0);

  return (
    <article className="grid gap-8">
      <div>
        <Link href="/signups" className="text-sm font-semibold text-ink-soft hover:text-ink">
          Back to signups
        </Link>
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h1 className="break-all">{s.email ?? <span className="text-ink-faint">Email deleted after retention</span>}</h1>
          <Code className="text-ink-soft">{s.id}</Code>
        </div>
        <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm text-ink-soft">
          <div className="flex gap-1.5">
            <dt>Scored</dt>
            <dd className="text-ink">{formatDateTime(s.createdAt)}</dd>
          </div>
          {s.externalUserId && (
            <div className="flex gap-1.5">
              <dt>Your user id</dt>
              <dd>
                <Code>{s.externalUserId}</Code>
              </dd>
            </div>
          )}
          <div className="flex gap-1.5">
            <dt>Rules version</dt>
            <dd className="text-ink">{s.rulesetVersion}</dd>
          </div>
        </dl>
      </div>

      <div className="grid gap-6 border-t border-rule pt-6 md:grid-cols-[auto_1fr] md:items-start md:gap-10">
        <div className="flex items-end gap-5">
          <p className="leading-none">
            <span className="text-6xl font-bold tabular-nums tracking-tight">{s.score}</span>
            <span className="ml-1 text-lg text-ink-faint">/100</span>
          </p>
          <div className="grid gap-1.5 pb-1">
            <ActionBadge action={s.recommendedAction} shadow={shadowed} />
            <span className="text-sm text-ink-soft">{STATUS_LABEL[s.status]}</span>
          </div>
        </div>
        <div className="grid gap-4">
          <p className="text-sm text-ink-soft">
            {shadowed
              ? `Recommended ${ACTION_LABEL[s.recommendedAction].toLowerCase()}. Shadow mode was on, so your app was told to allow.`
              : `Your app was told to ${ACTION_LABEL[s.action].toLowerCase()}.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <form action={setOutcomeAction}>
              <input type="hidden" name="id" value={s.id} />
              <input type="hidden" name="outcome" value="confirmed_legit" />
              <Button type="submit" variant={s.status === 'confirmed_legit' ? 'primary' : 'quiet'} aria-pressed={s.status === 'confirmed_legit'}>
                {s.status === 'confirmed_legit' ? 'Marked legit' : 'Mark legit'}
              </Button>
            </form>
            <form action={setOutcomeAction}>
              <input type="hidden" name="id" value={s.id} />
              <input type="hidden" name="outcome" value="confirmed_abuse" />
              <Button type="submit" variant={s.status === 'confirmed_abuse' ? 'primary' : 'quiet'} aria-pressed={s.status === 'confirmed_abuse'}>
                {s.status === 'confirmed_abuse' ? 'Marked abuse' : 'Mark abuse'}
              </Button>
            </form>
            <DeleteSignup id={s.id} />
          </div>
          <p className="text-sm text-ink-soft">
            Marking legit also stops future signups that link to this one from counting it as evidence.
          </p>
        </div>
      </div>

      <Section title="Why this score">
        <EvidenceTrack score={s.score} categories={s.categories} gateApplied={s.gateApplied} thresholds={s.thresholds} />
        <ol className="mt-6 grid gap-3">
          {s.reasons.map((r, i) => (
            <ReasonRow key={`${r.code}-${i}`} r={r} />
          ))}
          {s.reasons.length === 0 && <li className="text-ink-soft">No rule fired: nothing about this signup looked risky.</li>}
        </ol>
        {positive > 0 && (
          <p className="mt-5 text-sm text-ink-soft">
            Evidence adds up to {positive}
            {afterCaps !== positive && `, ${afterCaps} after each category's cap`}
            {s.gateApplied && ', then capped at 65 because nothing links this signup to an earlier one'}
            {afterCaps > 100 && ', and scores stop at 100'}. Final score {s.score}.
          </p>
        )}
      </Section>

      <Section title="Linked signups">
        {s.linkedSignups.length === 0 ? (
          <p className="text-sm text-ink-soft">This signup shares no identifier with any earlier one.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-rule-strong text-left text-ink-soft">
                <th scope="col" className="py-2 pr-4 font-semibold">Signup</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Created</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Status then</th>
                <th scope="col" className="py-2 font-semibold">Shares</th>
              </tr>
            </thead>
            <tbody>
              {s.linkedSignups.map((l) => (
                <tr key={l.signup_id} className="border-b border-rule">
                  <td className="py-2.5 pr-4">
                    <Link href={`/signups/${l.signup_id}`} className="font-mono text-cat-linkage underline-offset-2 hover:underline">
                      {l.signup_id}
                    </Link>
                  </td>
                  <td className="py-2.5 pr-4">{formatDate(new Date(l.created_at))}</td>
                  <td className="py-2.5 pr-4">{STATUS_LABEL[l.status] ?? l.status}</td>
                  <td className="py-2.5">{l.matched_on.map((m) => MATCH_LABEL[m] ?? m).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="What TrialGuard saw">
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-[8rem_1fr]">
          {SIGNAL_GROUPS.map(([key, label]) => (
            <SignalRow key={key} label={label} values={s.signals[key] ?? {}} />
          ))}
        </dl>
      </Section>

      <div className="grid gap-10 md:grid-cols-2">
        <Section title="Feedback history">
          {s.feedback.length === 0 ? (
            <p className="text-sm text-ink-soft">No feedback yet.</p>
          ) : (
            <ol className="grid gap-2 text-sm">
              {s.feedback.map((f, i) => (
                <li key={i} className="flex justify-between gap-4">
                  <span>
                    {STATUS_LABEL[f.outcome] ?? f.outcome.replace('_', ' ')}
                    <span className="text-ink-soft"> from {f.source === 'dashboard' ? 'the dashboard' : 'your API'}</span>
                    {f.note && <span className="block text-ink-soft">{f.note}</span>}
                  </span>
                  <span className="whitespace-nowrap text-ink-soft">{formatDateTime(f.recordedAt)}</span>
                </li>
              ))}
            </ol>
          )}
        </Section>
        <Section title="Metadata">
          {Object.keys(s.metadata).length === 0 ? (
            <p className="text-sm text-ink-soft">None sent with this signup.</p>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
              {Object.entries(s.metadata).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </Section>
      </div>
    </article>
  );
}

function ReasonRow({ r }: { r: StoredReason }) {
  const linked = typeof r.details?.linked_signup_id === 'string' ? (r.details.linked_signup_id as string) : null;
  const neutral = r.points === 0;
  return (
    <li className="grid grid-cols-[3.25rem_1fr] items-baseline gap-3">
      <span className={`text-right font-bold tabular-nums ${r.points < 0 ? 'text-allow' : neutral ? 'text-ink-faint' : ''}`}>
        {r.points > 0 ? `+${r.points}` : r.points}
      </span>
      <span>
        <span className="inline-flex items-center gap-2">
          <span
            className={`size-2.5 shrink-0 rounded-[2px] ${r.category === 'MITIGATING' ? 'hatch-mitigating' : ''}`}
            style={r.category === 'MITIGATING' ? undefined : { background: CATEGORY_COLOR[r.category] ?? 'var(--color-rule-strong)' }}
            aria-hidden
          />
          <span className={neutral ? 'text-ink-soft' : ''}>{r.message}</span>
        </span>
        <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-faint">
          <span>
            {CATEGORY_LABEL[r.category] ?? r.category}
            {neutral && ', shown for context, adds nothing'}
          </span>
          <span className="font-mono">{r.code}</span>
          {linked && (
            <span>
              Links to{' '}
              <Link href={`/signups/${linked}`} className="font-mono text-cat-linkage underline-offset-2 hover:underline">
                {linked}
              </Link>
            </span>
          )}
        </span>
      </span>
    </li>
  );
}

const MATCH_LABEL: Record<string, string> = {
  email_normalized: 'email',
  device_id: 'device',
  fingerprint: 'browser fingerprint',
  ip_ua: 'IP and browser',
  phone: 'phone',
  recovery_email: 'recovery email',
  payment_fingerprint: 'payment card',
};

const SIGNAL_GROUPS: [string, string][] = [
  ['email', 'Email'],
  ['network', 'Network'],
  ['device', 'Device'],
  ['behaviour', 'Behaviour'],
  ['velocity', 'Recent signups'],
];

const SIGNAL_LABEL: Record<string, string> = {
  domain_class: 'provider',
  disposable: 'disposable',
  plus_alias: 'plus alias',
  mx_valid: 'receives mail',
  domain_age_days: 'domain age (days)',
  ip_class: 'connection',
  asn: 'network (AS)',
  asn_class: 'network type',
  country: 'country',
  sdk_present: 'browser script ran',
  device_id_source: 'device id from',
  headless: 'automated browser',
  storage_blocked: 'storage blocked',
  timezone: 'timezone',
  time_to_submit_ms: 'time to submit',
  token_age_ms: 'token age',
  token_ip_match: 'same network as page load',
  device_24h: 'from this device, 24 h',
  ip_1h: 'from this IP, 1 h',
  subnet_24h: 'from this network, 24 h',
  email_domain_1h: 'from this domain, 1 h',
};

const VELOCITY_PHRASE: Record<string, string> = {
  device_24h: 'from this device in the last 24 hours',
  ip_1h: 'from this IP address in the last hour',
  subnet_24h: 'from this network in the last 24 hours',
  email_domain_1h: 'from this email domain in the last hour',
};

function show(key: string, v: unknown): string {
  if (v === null || v === undefined) return 'unknown';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (key.endsWith('_ms') && typeof v === 'number') return `${(v / 1000).toFixed(1)} s`;
  return String(v);
}

function SignalRow({ label, values }: { label: string; values: Record<string, unknown> }) {
  const entries = Object.entries(values).filter(([k]) => !k.endsWith('_hash'));
  return (
    <div className="contents">
      <dt className="font-semibold">{label}</dt>
      <dd className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {entries.length === 0 && <span className="text-ink-faint">Not available</span>}
        {entries.map(([k, v]) =>
          VELOCITY_PHRASE[k] ? (
            <span key={k}>
              {String(v)} <span className="text-ink-soft">{VELOCITY_PHRASE[k]}</span>
            </span>
          ) : (
            <span key={k}>
              <span className="text-ink-soft">{SIGNAL_LABEL[k] ?? k.replaceAll('_', ' ')}</span> {show(k, v)}
            </span>
          ),
        )}
      </dd>
    </div>
  );
}
