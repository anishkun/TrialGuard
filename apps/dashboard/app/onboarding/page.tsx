import { sql } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { rowsOf } from '@trialguard/core';
import { OnboardingForm } from '@/components/onboarding-form';
import { getSession } from '@/lib/context';
import { getDb } from '@/lib/server';

export const metadata = { title: 'Set up' };
export const dynamic = 'force-dynamic';

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const session = await getSession();
  if (!session) redirect('/login');
  const hasOrg = rowsOf(await getDb().execute(sql`select 1 from tg_tenants_for_user(${session.user.id}) limit 1`)).length > 0;
  // An organisation already exists: the keys were shown once, at creation. Send them onward.
  if (hasOrg && !(await searchParams).done) redirect('/');

  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <p className="mb-8 text-lg font-bold tracking-tight">TrialGuard</p>
      <h1>Set up your organisation</h1>
      <p className="mt-2 mb-8 max-w-prose text-ink-soft">
        You get test keys to integrate with and live keys for production. Everything starts in shadow mode: signups are scored
        and explained, and nobody is blocked until you say so.
      </p>
      <OnboardingForm apiBase={process.env.TG_PUBLIC_API_BASE ?? 'https://api.trialguard.dev'} />
    </main>
  );
}
