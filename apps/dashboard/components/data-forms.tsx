'use client';

import { useActionState } from 'react';
import { deleteUserDataAction, saveSettingsAction, type FormState } from '@/app/actions';
import { Button, Field, Input, Notice } from './ui';

export function AllowlistForm({ domains, ranges, retention, maxRetention, allowed }: { domains: string[]; ranges: string[]; retention: number; maxRetention: number; allowed: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSettingsAction, {});
  const area = 'min-h-24 w-full rounded-md border border-rule-strong bg-surface px-3 py-2 font-mono text-sm';
  return (
    <form action={action} className="grid gap-6">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.ok && state.message && <Notice tone="ok">{state.message}</Notice>}
      {!allowed && <Notice tone="warn">Allow-lists need the Starter plan or above.</Notice>}
      <Field label="Email domains" htmlFor="domains" hint="Signups from these domains always score 0, such as your own company or partners. One per line.">
        <textarea id="domains" name="allowlist_email_domains" defaultValue={domains.join('\n')} disabled={!allowed} className={area} placeholder="acme-corp.com" />
      </Field>
      <Field label="IP ranges" htmlFor="ranges" hint="Network rules and IP-based linking are skipped for these, such as your office or test lab. One address or CIDR range per line.">
        <textarea id="ranges" name="allowlist_ip_ranges" defaultValue={ranges.join('\n')} disabled={!allowed} className={area} placeholder="203.0.113.0/24" />
      </Field>
      <Field
        label="Raw data retention"
        htmlFor="retention"
        hint={`Raw email, IP address and browser details are deleted after this many days. Hashed identifiers stay so repeat signups can still be recognised, until you delete them. Your plan allows up to ${maxRetention} days.`}
      >
        <div className="flex items-center gap-2">
          <Input id="retention" name="retention_days" type="number" min={7} max={maxRetention} defaultValue={retention} className="w-24" />
          <span className="text-sm text-ink-soft">days</span>
        </div>
      </Field>
      <div>
        <Button variant="primary" type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

export function DeleteUserDataForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(deleteUserDataAction, {});
  return (
    <form action={action} className="grid gap-3">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.ok && state.message && <Notice tone="ok">{state.message}</Notice>}
      <Field label="Email address or signup id" htmlFor="query" hint="Deletes every matching signup, including other spellings of the same address (dots and plus tags in Gmail). This cannot be undone.">
        <div className="flex flex-wrap gap-2">
          <Input id="query" name="query" required className="min-w-72 flex-1" autoComplete="off" />
          <Button variant="danger" type="submit" disabled={pending}>
            {pending ? 'Deleting…' : 'Delete their data'}
          </Button>
        </div>
      </Field>
    </form>
  );
}
