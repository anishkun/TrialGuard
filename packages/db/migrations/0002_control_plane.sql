-- Control plane (dashboard), key rolling, and the worker's cross-tenant jobs.
--
-- Roles:
--   tg_app      the API. Tenant data only, RLS enforced (0001).
--   tg_control  the dashboard. Everything tg_app can do, plus creating organisations, tenants and
--               keys, plus the dashboard's own login tables. Still RLS-bound for tenant data.
--   The worker connects as tg_app; its one cross-tenant write goes through a narrow
--   SECURITY DEFINER function rather than a role that bypasses RLS wholesale (which RDS would
--   not allow anyway: BYPASSRLS needs a true superuser).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tg_control') THEN
    CREATE ROLE tg_control NOLOGIN;
  END IF;
END
$$;
GRANT tg_app TO tg_control;

-- Dashboard login (Better Auth). Not tenant data: users belong to organisations via org_members.
CREATE TABLE auth_users (
  id              text PRIMARY KEY,
  name            text NOT NULL,
  email           text NOT NULL UNIQUE,
  email_verified  boolean NOT NULL DEFAULT false,
  image           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_sessions (
  id          text PRIMARY KEY,
  expires_at  timestamptz NOT NULL,
  token       text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  ip_address  text,
  user_agent  text,
  user_id     text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE
);
CREATE INDEX auth_sessions_user ON auth_sessions (user_id);

CREATE TABLE auth_accounts (
  id                        text PRIMARY KEY,
  account_id                text NOT NULL,
  provider_id               text NOT NULL,
  user_id                   text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  access_token              text,
  refresh_token             text,
  id_token                  text,
  access_token_expires_at   timestamptz,
  refresh_token_expires_at  timestamptz,
  scope                     text,
  password                  text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_accounts_user ON auth_accounts (user_id);

CREATE TABLE auth_verifications (
  id          text PRIMARY KEY,
  identifier  text NOT NULL,
  value       text NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Single-owner organisations in the MVP (docs/10 "Deferred screens: team management").
CREATE TABLE org_members (
  org_id      text NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  user_id     text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  role        text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'admin', 'member')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX org_members_user ON org_members (user_id);

-- Keys: publishable keys are public by design, so the dashboard can show them again; secret keys
-- are shown once. Rolling a secret key revokes the old one after a grace period (docs/10 Screen 5).
ALTER TABLE api_keys ADD COLUMN display text;
ALTER TABLE tenants ADD COLUMN token_secret_rotated_at timestamptz;

CREATE OR REPLACE FUNCTION tg_resolve_api_key(key_sha256 text)
  RETURNS TABLE (key_id text, tenant_id text, kind text, mode text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public
  AS $$
    SELECT k.id, k.tenant_id, k.kind, t.mode
    FROM api_keys k JOIN tenants t ON t.id = k.tenant_id
    WHERE k.sha256 = key_sha256 AND (k.revoked_at IS NULL OR k.revoked_at > now())
  $$;

-- Which tenants may this dashboard user act on? The only way to go from a user to tenant ids.
CREATE FUNCTION tg_tenants_for_user(p_user_id text)
  RETURNS TABLE (org_id text, org_name text, tenant_id text, mode text, plan text, role text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public
  AS $$
    SELECT o.id, o.name, t.id, t.mode, t.plan, m.role
    FROM org_members m
    JOIN organisations o ON o.id = m.org_id
    JOIN tenants t ON t.org_id = o.id
    WHERE m.user_id = p_user_id
    ORDER BY o.created_at, t.mode
  $$;
REVOKE ALL ON FUNCTION tg_tenants_for_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tg_tenants_for_user(text) TO tg_control;

GRANT SELECT, INSERT, UPDATE, DELETE ON auth_users, auth_sessions, auth_accounts, auth_verifications, org_members TO tg_control;
GRANT SELECT, INSERT ON organisations TO tg_control;
GRANT INSERT ON tenants TO tg_control;
GRANT INSERT, UPDATE ON api_keys TO tg_control;

-- Retention (FR-8.2): null raw PII once raw_purge_at has passed, across all tenants, in batches.
-- Hashes, score and reasons stay. The browser timezone in the display snapshot is raw too.
CREATE FUNCTION tg_purge_expired_raw(batch integer)
  RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public
  AS $$
  DECLARE
    n integer;
  BEGIN
    WITH doomed AS (
      SELECT id FROM signups
      WHERE raw_purge_at <= now()
        AND (email_enc IS NOT NULL OR ip_enc IS NOT NULL OR ua_enc IS NOT NULL)
      ORDER BY raw_purge_at
      LIMIT batch
      FOR UPDATE SKIP LOCKED
    )
    UPDATE signups s
      SET email_enc = NULL, ip_enc = NULL, ua_enc = NULL,
          signals = s.signals #- '{display,device,timezone}'
      FROM doomed WHERE s.id = doomed.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END
  $$;
REVOKE ALL ON FUNCTION tg_purge_expired_raw(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tg_purge_expired_raw(integer) TO tg_app;
