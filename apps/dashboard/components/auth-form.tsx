'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { authClient } from '@/lib/auth-client';
import { Button, Field, Input, Notice } from './ui';

/** Sign in and sign up share one form: the difference is one field and one call. */
export function AuthForm({ mode }: { mode: 'signin' | 'signup' }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(form: FormData) {
    setPending(true);
    setError(null);
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    const res =
      mode === 'signup'
        ? await authClient.signUp.email({ email, password, name: String(form.get('name')) })
        : await authClient.signIn.email({ email, password });
    setPending(false);
    if (res.error) {
      setError(res.error.message ?? (mode === 'signup' ? 'Could not create the account.' : 'Email or password is wrong.'));
      return;
    }
    router.push(mode === 'signup' ? '/onboarding' : '/');
    router.refresh();
  }

  return (
    <form action={submit} className="grid gap-4">
      {error && <Notice tone="error">{error}</Notice>}
      {mode === 'signup' && (
        <Field label="Your name" htmlFor="name">
          <Input id="name" name="name" autoComplete="name" required />
        </Field>
      )}
      <Field label="Work email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password" htmlFor="password" hint={mode === 'signup' ? 'At least 10 characters.' : undefined}>
        <Input
          id="password"
          name="password"
          type="password"
          minLength={10}
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          required
        />
      </Field>
      <Button variant="primary" disabled={pending} type="submit">
        {mode === 'signup' ? (pending ? 'Creating account…' : 'Create account') : pending ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="text-sm text-ink-soft">
        {mode === 'signup' ? (
          <>Already have an account? <Link className="font-semibold text-cat-linkage underline-offset-2 hover:underline" href="/login">Sign in</Link></>
        ) : (
          <>New to TrialGuard? <Link className="font-semibold text-cat-linkage underline-offset-2 hover:underline" href="/signup">Create an account</Link></>
        )}
      </p>
    </form>
  );
}

export function AuthShell({ title, lead, children }: { title: string; lead: string; children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-16">
      <div className="w-full max-w-sm">
        <p className="mb-8 text-lg font-bold tracking-tight">TrialGuard</p>
        <h1>{title}</h1>
        <p className="mt-2 mb-6 text-ink-soft">{lead}</p>
        {children}
      </div>
    </main>
  );
}
