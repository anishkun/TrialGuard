import Link from 'next/link';
import type { ReactNode } from 'react';
import { AutoRefresh } from './auto-refresh';

/**
 * The first-session checklist (docs/10 "Onboarding flow"). It blocks nothing: it shows progress and
 * polls until the first scored signup arrives, when the overview replaces it.
 */
export function OnboardingChecklist({
  mode,
  sdkInstalled,
  publishableKey,
  apiBase,
}: {
  mode: 'live' | 'test';
  sdkInstalled: boolean;
  publishableKey: string | null;
  apiBase: string;
}) {
  const pre = 'mt-2 overflow-x-auto rounded-md border border-rule bg-surface p-3 font-mono text-[13px] leading-relaxed';
  return (
    <section aria-labelledby="onboarding" className="rounded-md border border-rule-strong bg-surface px-5 py-5">
      <AutoRefresh everyMs={5000} />
      <h2 id="onboarding">Get your first signup scored</h2>
      <p className="mt-1 text-sm text-ink-soft">No signups scored yet. This list updates by itself as each step happens.</p>
      <ol className="mt-5 grid gap-5">
        <Step done title="Create your keys">
          Your {mode} keys are under{' '}
          <Link className="font-semibold underline" href="/settings/keys">
            Settings, API keys
          </Link>
          .
        </Step>
        <Step done={sdkInstalled} title="Add the script to your signup page">
          {sdkInstalled ? (
            'The browser script has checked in.'
          ) : (
            <>
              Optional if you integrate server-side only, but device signals make scores sharper.
              <pre className={pre}>{`<script src="https://js.trialguard.dev/v1/trialguard.js" async></script>
<script>
  window.tgq = window.tgq || [];
  tgq.push(['init', { publishableKey: '${publishableKey ?? `tg_pk_${mode}_…`}' }]);
</script>`}</pre>
            </>
          )}
        </Step>
        <Step done={false} title="Score a signup from your backend">
          Call evaluate with your {mode} secret key. The result appears here within seconds.
          <pre className={pre}>{`curl ${apiBase}/v1/signups/evaluate \\
  -H "Authorization: Bearer tg_sk_${mode}_…" \\
  -H "Content-Type: application/json" \\
  -d '{"email":"alice+trial2@gmail.com","ip":"203.0.113.42"}'`}</pre>
          <p className="mt-2 text-sm text-ink-soft" role="status">
            Waiting for your first evaluate call…
          </p>
        </Step>
      </ol>
    </section>
  );
}

function Step({ done, title, children }: { done: boolean; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.5rem_1fr] gap-x-3" data-done={done}>
      <span
        aria-hidden
        className={`mt-0.5 grid h-5 w-5 place-items-center rounded-full border text-xs font-bold ${done ? 'border-allow bg-allow text-surface' : 'border-rule-strong text-transparent'}`}
      >
        ✓
      </span>
      <div className="min-w-0">
        <p className="font-semibold">
          {title}
          <span className="sr-only">{done ? ' (done)' : ' (to do)'}</span>
        </p>
        <div className="text-sm text-ink-soft">{children}</div>
      </div>
    </li>
  );
}
