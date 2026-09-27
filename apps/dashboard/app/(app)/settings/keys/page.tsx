import { KeyValue } from '@/components/copy';
import { RollSecretKey, RotateTokenSecret } from '@/components/key-actions';
import { Section } from '@/components/ui';
import { requireContext } from '@/lib/context';
import { formatDateTime } from '@/lib/format';
import { listKeys, tokenSecretRotatedAt } from '@/lib/mutations';
import { getDb } from '@/lib/server';

export const metadata = { title: 'API keys' };

export default async function Keys() {
  const ctx = await requireContext();
  const keys = await listKeys(getDb(), ctx.tenant.id);
  const rotated = await tokenSecretRotatedAt(getDb(), ctx.tenant.id);
  const publishable = keys.find((k) => k.kind === 'publishable');
  const secrets = keys.filter((k) => k.kind === 'secret');
  const prefix = `tg_sk_${ctx.mode}_`;

  return (
    <div className="grid max-w-3xl gap-10">
      <p className="text-ink-soft">
        These are your <strong className="text-ink">{ctx.mode}</strong> keys. Switch between live and test at the top of the page.
      </p>

      <Section title="Publishable key">
        <p className="mb-3 max-w-prose text-sm text-ink-soft">Goes in your signup page for the browser script. Safe to expose.</p>
        {publishable?.display ? <KeyValue value={publishable.display} /> : <p className="text-sm text-ink-soft">No publishable key.</p>}
      </Section>

      <Section title="Secret key">
        <p className="mb-3 max-w-prose text-sm text-ink-soft">
          For your backend only. Secret keys are shown once when they are created, so only the last four characters appear here.
        </p>
        <ul className="mb-4 grid gap-2">
          {secrets.map((k) => (
            <li key={`${k.last4}-${k.createdAt.toISOString()}`} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <code className="font-mono text-sm">
                {prefix}
                {'•'.repeat(8)}
                {k.last4}
              </code>
              <span className="text-sm text-ink-soft">
                created {formatDateTime(k.createdAt)}
                {k.revokesAt && <strong className="ml-2 text-verify">stops working {formatDateTime(k.revokesAt)}</strong>}
              </span>
            </li>
          ))}
        </ul>
        <RollSecretKey mode={ctx.mode} />
      </Section>

      <Section title="Browser token signing secret">
        <p className="mb-3 max-w-prose text-sm text-ink-soft">
          Signs the short-lived tokens the browser script hands to your backend. Rotating it invalidates tokens issued in the last 15
          minutes; signups with those tokens are still scored, without device signals.
        </p>
        <p className="mb-3 text-sm">Last rotated: {rotated ? formatDateTime(rotated) : 'never'}</p>
        <RotateTokenSecret />
      </Section>
    </div>
  );
}
