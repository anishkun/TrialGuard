import { redirect } from 'next/navigation';
import { AuthForm, AuthShell } from '@/components/auth-form';
import { getSession } from '@/lib/context';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

export default async function Login() {
  if (await getSession()) redirect('/');
  return (
    <AuthShell title="Sign in" lead="See which signups look like repeat free-trial users, and why.">
      <AuthForm mode="signin" />
    </AuthShell>
  );
}
