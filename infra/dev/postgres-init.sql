-- Roles for local development. In production these are created by the IaC with secrets from
-- Secrets Manager. `tg_app` carries the grants (created here or by migration 0001, whichever runs
-- first); `tg_api` is the login role the API uses. It is NOT the table owner, so RLS applies.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tg_app') THEN
    CREATE ROLE tg_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tg_api') THEN
    CREATE ROLE tg_api LOGIN PASSWORD 'dev' IN ROLE tg_app;
  END IF;
END
$$;
