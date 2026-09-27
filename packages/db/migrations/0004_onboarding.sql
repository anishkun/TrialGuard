-- Onboarding checklist (docs/10 "Onboarding flow"): when the browser script first fetched a client
-- token for this tenant. Set once by the API, read by the dashboard's "Install the SDK" step.
ALTER TABLE tenants ADD COLUMN first_client_token_at timestamptz;
