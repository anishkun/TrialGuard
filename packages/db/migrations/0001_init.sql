-- TrialGuard schema v1 (docs/15-architecture.md §15.7).
--
-- Tenant isolation (NFR-3.3) is enforced here, not only in the API: every tenant-owned table has
-- a row-level-security policy keyed on the transaction-local setting `app.tenant_id`. The API
-- connects as `tg_app`, which is not the table owner and does not bypass RLS. A query that forgets
-- to set the tenant sees nothing.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tg_app') THEN
    CREATE ROLE tg_app NOLOGIN;
  END IF;
END
$$;

CREATE FUNCTION tg_current_tenant() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '') $$;

CREATE TABLE organisations (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- One organisation owns a live and a test tenant, so sandbox data never mixes with live linkage.
CREATE TABLE tenants (
  id                       text PRIMARY KEY,
  org_id                   text NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  mode                     text NOT NULL CHECK (mode IN ('live', 'test')),
  plan                     text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'starter', 'growth', 'scale')),
  -- Secrets are stored wrapped by the KMS key-encryption key; plaintext never touches disk.
  salt_wrapped             bytea NOT NULL,  -- identifier-hashing salt (per tenant)
  dek_wrapped              bytea NOT NULL,  -- data key for raw PII fields
  token_secret_wrapped     bytea NOT NULL,  -- client-token HMAC secret
  settings                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  evaluations_this_period  integer NOT NULL DEFAULT 0,
  period_reset_at          timestamptz NOT NULL DEFAULT date_trunc('month', now()) + interval '1 month',
  created_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, mode)
);

CREATE TABLE api_keys (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('secret', 'publishable')),
  sha256      text NOT NULL UNIQUE,
  last4       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);
CREATE INDEX api_keys_tenant ON api_keys (tenant_id);

CREATE TABLE signups (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  status              text NOT NULL DEFAULT 'trial_active'
                        CHECK (status IN ('trial_active', 'trial_expired', 'converted_to_paid', 'confirmed_abuse', 'confirmed_legit')),
  trial_ends_at       timestamptz NOT NULL,
  score               smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  action              text NOT NULL CHECK (action IN ('allow', 'verify', 'restrict')),
  recommended_action  text NOT NULL CHECK (recommended_action IN ('allow', 'verify', 'restrict')),
  shadow_mode         boolean NOT NULL,
  reasons             jsonb NOT NULL,
  linked_signups      jsonb NOT NULL,
  -- Derived, non-PII signal snapshot: lets a new ruleset re-score history offline (§7.4).
  signals             jsonb NOT NULL,
  ruleset_version     text NOT NULL,
  -- Raw PII, AES-256-GCM with the tenant data key; nulled at raw_purge_at (FR-8.2).
  email_enc           bytea,
  ip_enc              bytea,
  ua_enc              bytea,
  raw_purge_at        timestamptz NOT NULL,
  external_user_id    text,
  metadata            jsonb NOT NULL DEFAULT '{}'::jsonb,
  ja4_hash            text,
  idempotency_key     text,
  request_hash        text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX signups_tenant_created ON signups (tenant_id, created_at DESC);
CREATE INDEX signups_raw_purge ON signups (raw_purge_at) WHERE email_enc IS NOT NULL OR ip_enc IS NOT NULL OR ua_enc IS NOT NULL;

-- The whole linkage feature is this index.
CREATE TABLE signup_identifiers (
  tenant_id  text NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('email_normalized', 'email_sequence', 'recovery_email', 'phone',
                                           'payment_fingerprint', 'device_id', 'fingerprint', 'ip_ua')),
  hash       bytea NOT NULL CHECK (octet_length(hash) = 32),
  signup_id  text NOT NULL REFERENCES signups(id) ON DELETE CASCADE,
  PRIMARY KEY (tenant_id, hash, kind, signup_id)
);
CREATE INDEX signup_identifiers_signup ON signup_identifiers (signup_id);

CREATE TABLE feedback (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL,
  signup_id    text NOT NULL REFERENCES signups(id) ON DELETE CASCADE,
  outcome      text NOT NULL CHECK (outcome IN ('confirmed_abuse', 'confirmed_legit', 'converted_to_paid', 'trial_expired',
                                                'trial_active', 'verification_passed', 'verification_failed')),
  note         text,
  source       text NOT NULL CHECK (source IN ('api', 'dashboard', 'automated')),
  recorded_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_signup ON feedback (signup_id, recorded_at);

CREATE TABLE security_events (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  kind        text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_events_tenant ON security_events (tenant_id, created_at DESC);

-- Row-level security ----------------------------------------------------------------------------

ALTER TABLE tenants            ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys           ENABLE ROW LEVEL SECURITY;
ALTER TABLE signups            ENABLE ROW LEVEL SECURITY;
ALTER TABLE signup_identifiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback           ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_events    ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON tenants            USING (id = tg_current_tenant()) WITH CHECK (id = tg_current_tenant());
CREATE POLICY tenant_isolation ON api_keys           USING (tenant_id = tg_current_tenant()) WITH CHECK (tenant_id = tg_current_tenant());
CREATE POLICY tenant_isolation ON signups            USING (tenant_id = tg_current_tenant()) WITH CHECK (tenant_id = tg_current_tenant());
CREATE POLICY tenant_isolation ON signup_identifiers USING (tenant_id = tg_current_tenant()) WITH CHECK (tenant_id = tg_current_tenant());
CREATE POLICY tenant_isolation ON feedback           USING (tenant_id = tg_current_tenant()) WITH CHECK (tenant_id = tg_current_tenant());
CREATE POLICY tenant_isolation ON security_events    USING (tenant_id = tg_current_tenant()) WITH CHECK (tenant_id = tg_current_tenant());

-- API-key lookup happens before the tenant is known, so it goes through one narrow
-- SECURITY DEFINER function instead of a policy hole: given a key hash, return its tenant.
CREATE FUNCTION tg_resolve_api_key(key_sha256 text)
  RETURNS TABLE (key_id text, tenant_id text, kind text, mode text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public
  AS $$
    SELECT k.id, k.tenant_id, k.kind, t.mode
    FROM api_keys k JOIN tenants t ON t.id = k.tenant_id
    WHERE k.sha256 = key_sha256 AND k.revoked_at IS NULL
  $$;

REVOKE ALL ON FUNCTION tg_resolve_api_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tg_resolve_api_key(text) TO tg_app;
GRANT EXECUTE ON FUNCTION tg_current_tenant() TO tg_app;

-- organisations are managed by the control plane (dashboard), not the tenant API.
GRANT SELECT, UPDATE ON tenants TO tg_app;
GRANT SELECT ON api_keys TO tg_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON signups, signup_identifiers, feedback TO tg_app;
GRANT SELECT, INSERT ON security_events TO tg_app;
