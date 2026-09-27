-- Billing (docs/15-architecture.md §15.9, docs/11-pricing.md §11.4): Stripe customers per
-- organisation, per-day usage for overage metering, and the narrow functions that let the
-- dashboard (webhooks) and the worker (meter reports) act across tenants without bypassing RLS.

-- One Stripe customer per organisation. Control-plane data, like org_members: not tenant data.
CREATE TABLE billing_customers (
  org_id                  text PRIMARY KEY REFERENCES organisations(id) ON DELETE CASCADE,
  stripe_customer_id      text NOT NULL UNIQUE,
  stripe_subscription_id  text,
  subscription_status     text,
  -- Usage before this is never reported: those days were on the Free plan.
  subscribed_at           timestamptz,
  updated_at              timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON billing_customers TO tg_control;

-- Evaluations per tenant per UTC day, incremented by the API in the evaluation transaction.
-- Dry runs are not stored and so not counted (§11.4). Tenant data: RLS as in 0001.
CREATE TABLE usage_daily (
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day          date NOT NULL,
  evaluations  integer NOT NULL DEFAULT 0,
  -- Set once the day has been sent to Stripe as a meter event.
  reported_at  timestamptz,
  PRIMARY KEY (tenant_id, day)
);
ALTER TABLE usage_daily ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON usage_daily USING (tenant_id = tg_current_tenant()) WITH CHECK (tenant_id = tg_current_tenant());
GRANT SELECT, INSERT, UPDATE ON usage_daily TO tg_app;

-- Webhook: apply the plan of a Stripe subscription to both tenants of the organisation.
CREATE FUNCTION tg_set_org_plan(p_org_id text, p_plan text)
  RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public
  AS $$
  DECLARE
    n integer;
  BEGIN
    IF p_plan NOT IN ('free', 'starter', 'growth', 'scale') THEN
      RAISE EXCEPTION 'unknown plan %', p_plan;
    END IF;
    UPDATE tenants SET plan = p_plan WHERE org_id = p_org_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END
  $$;
REVOKE ALL ON FUNCTION tg_set_org_plan(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tg_set_org_plan(text, text) TO tg_control;

-- Worker: completed days of live usage for organisations with a subscription, not yet reported.
-- Plans without overage (free, and scale, which is invoiced by contract) are left out.
CREATE FUNCTION tg_usage_to_report(p_limit integer)
  RETURNS TABLE (tenant_id text, day date, evaluations integer, stripe_customer_id text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public
  AS $$
    SELECT u.tenant_id, u.day, u.evaluations, b.stripe_customer_id
    FROM usage_daily u
    JOIN tenants t ON t.id = u.tenant_id
    JOIN billing_customers b ON b.org_id = t.org_id
    WHERE u.reported_at IS NULL
      AND u.day < (now() AT TIME ZONE 'utc')::date
      -- Stripe rejects meter events older than 35 days.
      AND u.day >= (now() AT TIME ZONE 'utc')::date - 30
      AND t.mode = 'live'
      AND t.plan IN ('starter', 'growth')
      AND b.stripe_subscription_id IS NOT NULL
      AND u.day >= (b.subscribed_at AT TIME ZONE 'utc')::date
    ORDER BY u.day, u.tenant_id
    LIMIT p_limit
  $$;
REVOKE ALL ON FUNCTION tg_usage_to_report(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tg_usage_to_report(integer) TO tg_app;

CREATE FUNCTION tg_mark_usage_reported(p_tenant_id text, p_day date)
  RETURNS void
  LANGUAGE sql SECURITY DEFINER
  SET search_path = public
  AS $$
    UPDATE usage_daily SET reported_at = now() WHERE tenant_id = p_tenant_id AND day = p_day
  $$;
REVOKE ALL ON FUNCTION tg_mark_usage_reported(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tg_mark_usage_reported(text, date) TO tg_app;
