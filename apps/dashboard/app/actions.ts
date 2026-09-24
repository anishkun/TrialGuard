'use server';

import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getAuth } from '@/lib/auth';
import * as billing from '@/lib/billing';
import { getSession, MODE_COOKIE, requireContext, type Mode } from '@/lib/context';
import * as m from '@/lib/mutations';
import { getDb, getKms, getStripe, getTenancy } from '@/lib/server';
import { reportError } from '@trialguard/telemetry';

/**
 * Server actions. Every one re-checks the session and organisation membership through
 * requireContext() — a form post is never trusted to name its own tenant.
 */

export interface FormState {
  ok?: boolean;
  error?: string;
  message?: string;
  /** A secret shown exactly once (new keys). */
  secret?: string;
  keys?: { mode: Mode; secretKey: string; publishableKey: string }[];
}

async function guard<T>(fn: () => Promise<T>): Promise<T | FormState> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof m.UserError) return { error: err.message };
    // redirect() and notFound() throw control-flow errors that must propagate.
    if (err && typeof err === 'object' && 'digest' in err) throw err;
    console.error('[dashboard] action failed', err);
    reportError(err, { where: 'server-action' });
    return { error: 'Something went wrong on our side. Nothing was changed; try again.' };
  }
}

export async function createOrganisationAction(_prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) redirect('/login');
  return guard(async () => {
    const org = await m.createOrganisation(getDb(), await getKms(), session.user.id, String(form.get('name') ?? ''));
    return {
      ok: true,
      keys: [
        { mode: 'test' as const, secretKey: org.test.secretKey, publishableKey: org.test.publishableKey },
        { mode: 'live' as const, secretKey: org.live.secretKey, publishableKey: org.live.publishableKey },
      ],
    };
  });
}

export async function setModeAction(form: FormData): Promise<void> {
  await requireContext();
  const mode: Mode = form.get('mode') === 'live' ? 'live' : 'test';
  (await cookies()).set(MODE_COOKIE, mode, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  revalidatePath('/', 'layout');
}

export async function setOutcomeAction(form: FormData): Promise<void> {
  const ctx = await requireContext();
  const id = String(form.get('id'));
  const outcome = form.get('outcome') === 'confirmed_abuse' ? 'confirmed_abuse' : 'confirmed_legit';
  await m.setOutcome(getDb(), ctx.tenant, id, outcome);
  revalidatePath(`/signups/${id}`);
  revalidatePath('/signups');
}

export async function deleteSignupAction(form: FormData): Promise<void> {
  const ctx = await requireContext();
  await m.deleteSignup(getDb(), ctx.tenant, String(form.get('id')));
  revalidatePath('/signups');
  redirect('/signups?deleted=1');
}

export async function deleteUserDataAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireContext();
  return guard(async () => {
    const n = await m.deleteUserData(getDb(), ctx.tenant, String(form.get('query') ?? ''));
    revalidatePath('/', 'layout');
    return { ok: true, message: n === 0 ? 'No signups matched. Nothing was deleted.' : `Deleted ${n} signup${n === 1 ? '' : 's'} and every signal stored for ${n === 1 ? 'it' : 'them'}.` };
  });
}

function settingsPatch(form: FormData): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const n = (k: string) => (form.has(k) ? Number(form.get(k)) : undefined);
  if (form.has('shadow_mode')) patch.shadow_mode = form.get('shadow_mode') === 'on';
  if (form.has('verify') && form.has('restrict')) patch.thresholds = { verify: n('verify'), restrict: n('restrict') };
  if (form.has('default_trial_length_days')) patch.default_trial_length_days = n('default_trial_length_days');
  if (form.has('per_trial_cost')) patch.per_trial_cost = n('per_trial_cost');
  if (form.has('sdk_absent_neutral_present')) patch.sdk_absent_neutral = form.get('sdk_absent_neutral') === 'on';
  if (form.has('retention_days')) patch.retention_days = n('retention_days');
  const list = (k: string) =>
    String(form.get(k) ?? '')
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  if (form.has('allowlist_email_domains')) patch.allowlist_email_domains = list('allowlist_email_domains');
  if (form.has('allowlist_ip_ranges')) patch.allowlist_ip_ranges = list('allowlist_ip_ranges');
  return patch;
}

export async function saveSettingsAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireContext();
  return guard(async () => {
    await m.updateSettings(getDb(), ctx.tenant, settingsPatch(form));
    (await getTenancy()).invalidate(ctx.tenant.id);
    revalidatePath('/', 'layout');
    return { ok: true, message: 'Changes saved. The API picks them up within a minute.' };
  });
}

export async function rollSecretKeyAction(_prev: FormState): Promise<FormState> {
  const ctx = await requireContext();
  return guard(async () => {
    const secret = await m.rollSecretKey(getDb(), ctx.tenant);
    revalidatePath('/settings/keys');
    return { ok: true, secret };
  });
}

export async function rotateTokenSecretAction(_prev: FormState): Promise<FormState> {
  const ctx = await requireContext();
  return guard(async () => {
    await m.rotateTokenSecret(getDb(), await getKms(), ctx.tenant);
    (await getTenancy()).invalidate(ctx.tenant.id);
    revalidatePath('/settings/keys');
    return { ok: true, message: 'Signing secret rotated.' };
  });
}

// --- Billing (Settings → Plan and billing) ---------------------------------------------------------

function stripeOrError() {
  const cfg = billing.billingConfig();
  const stripe = getStripe();
  if (!cfg || !stripe) throw new m.UserError('Billing is not set up on this deployment. Write to us to change plan.');
  return { cfg, stripe };
}

const dashboardUrl = () => process.env.BETTER_AUTH_URL ?? 'http://localhost:3000';

export async function startCheckoutAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireContext();
  const url = await guard(async () => {
    const { cfg, stripe } = stripeOrError();
    return billing.startCheckout(getDb(), stripe, cfg, {
      orgId: ctx.org.id,
      orgName: ctx.org.name,
      email: ctx.user.email,
      currentPlan: ctx.tenant.plan,
      plan: String(form.get('plan') ?? ''),
      baseUrl: dashboardUrl(),
    });
  });
  if (typeof url !== 'string') return url;
  redirect(url);
}

export async function openPortalAction(_prev: FormState): Promise<FormState> {
  const ctx = await requireContext();
  const url = await guard(async () => billing.openPortal(getDb(), stripeOrError().stripe, ctx.org.id, `${dashboardUrl()}/settings/billing`));
  if (typeof url !== 'string') return url;
  redirect(url);
}

export async function upgradeAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireContext();
  return guard(async () => {
    const { cfg, stripe } = stripeOrError();
    await billing.upgradeSubscription(getDb(), stripe, cfg, ctx.org.id, String(form.get('plan') ?? ''));
    const tenancy = await getTenancy();
    for (const id of Object.values(ctx.tenantIds)) tenancy.invalidate(id);
    revalidatePath('/', 'layout');
    return { ok: true, message: 'Upgraded to Growth. The prorated difference is charged now.' };
  });
}

export async function signOutAction(): Promise<void> {
  await getAuth().api.signOut({ headers: await headers() });
  redirect('/login');
}
