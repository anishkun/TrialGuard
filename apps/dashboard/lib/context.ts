import 'server-only';
import { sql } from 'drizzle-orm';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { rowsOf, type TenantContext } from '@trialguard/core';
import { getAuth } from './auth';
import { getDb, getTenancy } from './server';

export type Mode = 'live' | 'test';
export const MODE_COOKIE = 'tg_mode';

export interface DashboardContext {
  user: { id: string; name: string; email: string };
  org: { id: string; name: string };
  mode: Mode;
  tenant: TenantContext;
  /** Both tenants of the organisation, for the live/test switch. */
  tenantIds: Record<Mode, string>;
}

interface TenantRow {
  org_id: string;
  org_name: string;
  tenant_id: string;
  mode: Mode;
}

export async function getSession() {
  const h = await headers(); // read first: marks the route dynamic before anything touches the database
  return getAuth().api.getSession({ headers: h });
}

/**
 * Every page and every server action starts here: signed in, member of an organisation, acting on
 * one of *that organisation's* tenants. Row-level security then confines every query to it.
 */
export async function requireContext(): Promise<DashboardContext> {
  const session = await getSession();
  if (!session) redirect('/login');
  const rows = rowsOf<TenantRow>(await getDb().execute(sql`select * from tg_tenants_for_user(${session.user.id})`));
  if (rows.length === 0) redirect('/onboarding');

  const orgId = rows[0]!.org_id;
  const mine = rows.filter((r) => r.org_id === orgId);
  const tenantIds = Object.fromEntries(mine.map((r) => [r.mode, r.tenant_id])) as Record<Mode, string>;
  const requested = (await cookies()).get(MODE_COOKIE)?.value;
  const mode: Mode = requested === 'live' ? 'live' : 'test';

  return {
    user: { id: session.user.id, name: session.user.name, email: session.user.email },
    org: { id: orgId, name: rows[0]!.org_name },
    mode,
    tenant: await (await getTenancy()).context(tenantIds[mode]),
    tenantIds,
  };
}
