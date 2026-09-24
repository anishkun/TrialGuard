'use client';

import { useActionState } from 'react';
import { openPortalAction, startCheckoutAction, upgradeAction, type FormState } from '@/app/actions';
import { Button, Notice } from './ui';

export function CheckoutButton({ plan, label }: { plan: 'starter' | 'growth'; label: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(startCheckoutAction, {});
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="plan" value={plan} />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <Button variant="primary" type="submit" disabled={pending}>
        {pending ? 'Opening checkout…' : label}
      </Button>
    </form>
  );
}

export function UpgradeButton() {
  const [state, action, pending] = useActionState<FormState, FormData>(upgradeAction, {});
  if (state.ok) return <Notice tone="ok">{state.message}</Notice>;
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="plan" value="growth" />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <Button variant="primary" type="submit" disabled={pending}>
        {pending ? 'Upgrading…' : 'Upgrade to Growth'}
      </Button>
    </form>
  );
}

export function PortalButton() {
  const [state, action, pending] = useActionState<FormState>(openPortalAction, {});
  return (
    <form action={action} className="grid gap-2">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <Button type="submit" disabled={pending}>
        {pending ? 'Opening…' : 'Manage billing'}
      </Button>
    </form>
  );
}
