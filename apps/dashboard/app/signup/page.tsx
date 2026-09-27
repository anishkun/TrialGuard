import { redirect } from 'next/navigation';
import { AuthForm, AuthShell } from '@/components/auth-form';
import { getSession } from '@/lib/context';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Create an account' };

export default async function Signup() {
  if (await getSession()) redirect('/onboarding');
  return (
    <AuthShell title="Create an account" lead="New accounts start in shadow mode: every signup is scored, nobody is blocked.">
      <AuthForm mode="signup" />
    </AuthShell>
  );
}
