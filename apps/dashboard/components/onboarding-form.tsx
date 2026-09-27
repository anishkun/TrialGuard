'use client';

import { useActionState } from 'react';
import { createOrganisationAction, type FormState } from '@/app/actions';
import { KeyValue } from './copy';
import { Button, Field, Input, LinkButton, Notice } from './ui';

export function OnboardingForm({ apiBase }: { apiBase: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createOrganisationAction, {});

  if (state.ok && state.keys) {
    const test = state.keys.find((k) => k.mode === 'test')!;
    return (
      <div className="grid gap-8">
        <Notice tone="warn">
          Copy your secret keys now. This is the only time they are shown; if you lose one, roll a new one in Settings.
        </Notice>
        {state.keys.map((k) => (
          <div key={k.mode} className="grid gap-2">
            <h2>{k.mode === 'test' ? 'Test keys' : 'Live keys'}</h2>
            <dl className="grid gap-2 text-sm sm:grid-cols-[9rem_1fr] sm:items-center">
              <dt className="text-ink-soft">Publishable</dt>
              <dd className="min-w-0"><KeyValue value={k.publishableKey} /></dd>
              <dt className="text-ink-soft">Secret</dt>
              <dd className="min-w-0"><KeyValue value={k.secretKey} /></dd>
            </dl>
          </div>
        ))}
        <div className="grid gap-3">
          <h2>Add the script to your signup page</h2>
          <pre className="overflow-x-auto rounded-md border border-rule bg-surface p-4 font-mono text-[13px] leading-relaxed">{`<script src="https://js.trialguard.dev/v1/trialguard.js" async></script>
<script>
  window.tgq = window.tgq || [];
  tgq.push(['init', { publishableKey: '${test.publishableKey}' }]);
</script>`}</pre>
          <h2 className="mt-2">Score a signup from your backend</h2>
          <pre className="overflow-x-auto rounded-md border border-rule bg-surface p-4 font-mono text-[13px] leading-relaxed">{`curl ${apiBase}/v1/signups/evaluate \
  -H "Authorization: Bearer ${test.secretKey}" \
  -H "Content-Type: application/json" \
  -d '{"email":"alice+trial2@gmail.com","ip":"203.0.113.42"}'`}</pre>
          <p className="text-sm text-ink-soft">Your first scored signup shows up on the Signups page within seconds.</p>
        </div>
        <div>
          <LinkButton href="/" variant="primary">Go to the dashboard</LinkButton>
        </div>
      </div>
    );
  }

  return (
    <form action={action} className="grid max-w-sm gap-4">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <Field label="Organisation name" htmlFor="name" hint="Usually your company or product name. You can have test and live data under it.">
        <Input id="name" name="name" required minLength={2} maxLength={80} autoFocus />
      </Field>
      <Button variant="primary" type="submit" disabled={pending}>
        {pending ? 'Creating…' : 'Create organisation'}
      </Button>
    </form>
  );
}
