import Link from 'next/link';
import { Section } from '@/components/ui';
import { requireContext } from '@/lib/context';
import { formatDateTime, num, timeAgo } from '@/lib/format';
import { listSecurityEvents } from '@/lib/queries';
import { getDb } from '@/lib/server';

export const metadata = { title: 'Security events' };

/** What each recorded kind means for the customer, and what (if anything) to do. */
const KINDS: Record<string, { label: string; meaning: string }> = {
  client_token_bad_signature: {
    label: 'Forged browser token',
    meaning:
      'A signup arrived with a browser token whose signature does not verify: it was made up or altered. The signup was scored as if the script had not run, and flagged.',
  },
  client_token_wrong_tenant: {
    label: 'Another account’s browser token',
    meaning:
      'A signup arrived with a token issued for a different TrialGuard account, for example copied from another site that uses TrialGuard. It was scored and flagged.',
  },
};

const DAYS = 30;

export default async function Security() {
  const ctx = await requireContext();
  const { counts, recent } = await listSecurityEvents(getDb(), ctx.tenant.id, DAYS);
  return (
    <div className="grid max-w-3xl gap-10">
      <p className="max-w-prose text-ink-soft">
        Attempts to tamper with the browser tokens of your <strong className="text-ink">{ctx.mode}</strong> signups in the last {DAYS} days. None
        of them is ever rejected: every signup is still scored, and the tampering counts against it. A steady trickle usually means someone is
        scripting signups; a spike, that they are trying to get around the script.
      </p>

      {counts.length === 0 ? (
        <Section title="Nothing recorded">
          <p className="text-sm text-ink-soft">No forged or foreign tokens in the last {DAYS} days.</p>
        </Section>
      ) : (
        <>
          <Section title="By kind">
            <dl className="grid gap-5">
              {counts.map((c) => (
                <div key={c.kind}>
                  <dt className="flex flex-wrap items-baseline gap-x-3">
                    <span className="font-semibold">{KINDS[c.kind]?.label ?? c.kind}</span>
                    <span className="text-sm text-ink-soft">
                      {num(c.count)} · last {timeAgo(c.last)}
                    </span>
                  </dt>
                  {KINDS[c.kind] && <dd className="mt-1 max-w-prose text-sm text-ink-soft">{KINDS[c.kind]!.meaning}</dd>}
                </div>
              ))}
            </dl>
          </Section>
          <Section title="Most recent">
            <ul className="grid gap-1.5 text-sm">
              {recent.map((e) => (
                <li key={e.id} className="flex flex-wrap gap-x-4">
                  <span className="w-44 text-ink-soft">{formatDateTime(e.createdAt)}</span>
                  <span>{KINDS[e.kind]?.label ?? e.kind}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm text-ink-soft">
              The affected signups carry the reason in their evidence; filter{' '}
              <Link className="font-semibold underline" href="/signups">
                Signups
              </Link>{' '}
              by the same period to review them.
            </p>
          </Section>
        </>
      )}
    </div>
  );
}
