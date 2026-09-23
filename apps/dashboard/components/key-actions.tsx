'use client';

import { useActionState, useState } from 'react';
import { rollSecretKeyAction, rotateTokenSecretAction, type FormState } from '@/app/actions';
import { KeyValue } from './copy';
import { Button, Notice } from './ui';

export function RollSecretKey({ mode }: { mode: 'live' | 'test' }) {
  const [state, action, pending] = useActionState<FormState>(rollSecretKeyAction, {});
  const [confirming, setConfirming] = useState(false);

  if (state.secret) {
    return (
      <div className="grid gap-2">
        <Notice tone="warn">
          This is the only time the new key is shown. The previous key keeps working for 24 hours, so you can deploy this one without
          downtime.
        </Notice>
        <KeyValue value={state.secret} />
      </div>
    );
  }
  if (!confirming) {
    return (
      <Button type="button" onClick={() => setConfirming(true)}>
        Roll {mode} secret key
      </Button>
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <span className="text-sm">A new key replaces the current one, which stops working in 24 hours.</span>
      <Button variant="primary" type="submit" disabled={pending}>
        {pending ? 'Rolling…' : 'Roll key'}
      </Button>
      <Button variant="ghost" type="button" onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </form>
  );
}

export function RotateTokenSecret() {
  const [state, action, pending] = useActionState<FormState>(rotateTokenSecretAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={pending}>
        {pending ? 'Rotating…' : 'Rotate signing secret'}
      </Button>
      {state.ok && <span className="text-sm text-allow">{state.message}</span>}
      {state.error && <span className="text-sm text-restrict">{state.error}</span>}
    </form>
  );
}
