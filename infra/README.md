# Infrastructure

OpenTofu for AWS, single region (`eu-central-1` by default). The design is in [docs/15-architecture.md](../docs/15-architecture.md) §15.10.

```
CloudFront ─┬─ api.<domain>  ─► ALB ─► ECS: api        (JA4 + viewer-address headers added at the edge)
            ├─ app.<domain>  ─► ALB ─► ECS: dashboard
            ├─ js.<domain>   ─► S3:  browser SDK bundle
            └─ docs.<domain> ─► S3:  docs site
ECS: worker (BullMQ)                RDS Postgres 16 (RLS)    ElastiCache Valkey 8
KMS: tenant key-encryption key      S3: reference data       Secrets Manager: DB URLs, auth secret
```

- The load balancer accepts traffic only from CloudFront's origin-facing addresses.
- Tasks run in private subnets. Postgres and Valkey accept only the task security group.
- IAM is per service:
  - **API:** decrypt tenant keys, read reference data.
  - **Dashboard:** decrypt and generate tenant keys.
  - **Worker:** read and write reference data.

  KMS use is restricted to TrialGuard's encryption context.
- Database roles:
  - The owner password is managed by RDS in Secrets Manager.
  - Services log in as `tg_api`, `tg_worker` and `tg_dashboard`, which are members of the RLS-bound `tg_app` / `tg_control` roles from migrations 0001 and 0002.

| Module | Contents |
|---|---|
| `modules/network` | VPC, two AZs, one NAT gateway, S3 gateway endpoint |
| `modules/data` | RDS, ElastiCache (Valkey), KMS key, reference bucket |
| `modules/service` | One Fargate service: task definition, IAM roles, logs, autoscaling |
| `modules/edge` | CloudFront distributions, us-east-1 certificate, SDK and docs buckets, DNS, WAF |
| `modules/stack` | One whole environment: everything above, plus the ALB, ECR, secrets, ECS cluster, the four services and the alarms |
| `envs/prod` | Production: `modules/stack` with production sizes, its own state |
| `envs/staging` | Staging: the same stack at the smallest sizes, no WAF, no deletion protection |

## First deployment

Prerequisites:
- an AWS account;
- a Route 53 hosted zone for your domain;
- an S3 bucket for state;
- OpenTofu 1.8 or later.

The steps are the same for `envs/staging`; do staging first. Staging needs its own hosted zone, for example a
`staging.example.com` zone delegated from the main one.

1. **State backend.** Copy `envs/prod/backend.hcl.example` to `backend.hcl` and fill it in. Then:
   ```bash
   cd infra/envs/prod
   tofu init -backend-config=backend.hcl
   ```
2. **Registries first**, so there is somewhere to push images:
   ```bash
   tofu apply -target=module.stack.aws_ecr_repository.this -var domain=example.com -var image_tag=bootstrap
   ```
3. **Build and push** from the repository root:
   ```bash
   for s in api worker dashboard; do docker build --target $s -t <ecr-url>-$s:<sha> . && docker push <ecr-url>-$s:<sha>; done
   ```
4. **Everything else:**
   ```bash
   tofu apply -var domain=example.com -var image_tag=<sha>
   ```
   Optional settings, all empty by default (see `variables.tf`):
   - `ipinfo_token` for ASN and country data;
   - `stripe_secret_key`, `stripe_webhook_secret`, `stripe_prices` for self-serve billing (below);
   - `otel_endpoint`, `otel_headers` for metrics and traces, `sentry_dsn` for errors (below);
   - `alarm_email` for the alarm notifications.
5. **Migrate.** This applies the schema and creates the service login roles:
   ```bash
   aws ecs run-task --cluster <cluster> --task-definition <migrate_task_definition> --launch-type FARGATE \
     --network-configuration "awsvpcConfiguration={subnets=[<service_subnets>],securityGroups=[<service_security_group>]}"
   ```
   The services start healthy once the roles exist.
6. **Publish the SDK and docs:**
   ```bash
   aws s3 cp packages/sdk-browser/dist/trialguard.js s3://<static_buckets.js>/v1/trialguard.js --cache-control "public, max-age=300"
   aws s3 sync apps/docs/dist s3://<static_buckets.docs> --delete
   ```

After that, `.github/workflows/deploy.yml` does steps 3–6 on each manual run, for one environment at a time.
Run it for **staging** first: it builds the images from the commit. Then run it for **prod**: it does not
build, it copies the images staging ran for that commit (same digests) and refuses if there are none. Each
run ends with a smoke test through CloudFront. The workflow's header lists the GitHub environment variables
and secrets it reads.

## Billing (Stripe)

Without the `stripe_*` variables there is no self-serve billing and plans are set by hand. To turn it on:

1. In Stripe, create a **billing meter** with event name `trialguard_evaluations` (or set `stripe_meter_event`),
   aggregation *sum*, customer mapping by `stripe_customer_id`.
2. For Starter and Growth, create two prices each:
   - a flat monthly price ($49, $199);
   - a metered price on that meter, **graduated**: the first 10,000 (Starter) or 50,000 (Growth) at $0,
     then $0.006 or $0.005 each. The allowance lives here, not in code.
3. Add a webhook endpoint `https://app.<domain>/api/stripe/webhook` for `checkout.session.completed` and
   `customer.subscription.*`.
4. Enable the Customer Portal (payment methods, invoices, cancellation at period end).
5. Set `stripe_secret_key`, `stripe_webhook_secret` and `stripe_prices`, and apply.

The worker reports each finished UTC day of usage hourly; the dashboard's webhook sets the plan.

## Observability

- **Logs:** CloudWatch, one log group per service.
- **Metrics and traces:** exported over OTLP when `otel_endpoint` is set. For Grafana Cloud, use its OTLP
  gateway URL and put `Authorization=Basic <base64 instance-id:token>` in `otel_headers`. Metrics include
  `tg.http.server.duration`, `tg.enrichment.duration` and `tg.enrichment.errors` per step, `tg.cache.lookups`
  (hit and miss), `tg.evaluations`, `tg.worker.jobs`, and `tg.reference.age` / `tg.reference.stale` per list.
  Alert on reference staleness and cache hit rate in Grafana.
- **Errors:** sent to GlitchTip or Sentry when `sentry_dsn` is set. Both use the same SDK. Email addresses,
  IPs, keys, request bodies, headers and source context are removed before anything leaves the task.
- **Alarms:** CloudWatch alarms notify the `alarms_topic` SNS topic (and `alarm_email`, once the subscription
  is confirmed):
  - API 5xx, p95 and p99 latency (NFR-1.1), unhealthy tasks;
  - CPU and memory of every service;
  - database CPU and free storage, Valkey CPU and memory;
  - log patterns: unhandled API errors, worker job failures, rejected reference lists, failed Stripe webhooks.

## WAF

On in production, off in staging (`waf`). The API and the dashboard get different rules:
- **API:** only AWS's known-bad-inputs group. Signups from Tor, VPNs and bad-reputation addresses must
  reach the API to be scored, and customer metadata is arbitrary JSON, so body rules would risk breaking
  signup flows.
- **Dashboard:** IP reputation, the common rule set, known bad inputs, and at most 100 sign-in attempts per
  address per 5 minutes.

## Cost at MVP scale

About $250–500 a month before the IP vendor, in line with §5.2.5:
- two 0.5 vCPU API tasks, one worker, one dashboard task;
- `db.t4g.medium` Postgres;
- `cache.t4g.small` Valkey;
- one NAT gateway;
- CloudFront.

`multi_az = true` roughly doubles the database and cache line items. Turn it on with the first paying customer.
WAF adds about $15 a month plus $0.60 per million requests. Staging runs at about a third of production.

## Not yet covered

- A first `tofu apply`. Everything here passes `tofu validate` but has not run against AWS.
- Dashboards in Grafana (the metrics are exported; the boards and alert rules are not in code).
