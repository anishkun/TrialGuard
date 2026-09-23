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
| `modules/edge` | CloudFront distributions, us-east-1 certificate, SDK and docs buckets, DNS |
| `envs/prod` | Everything above, plus the ALB, ECR, secrets, ECS cluster and the four services |

## First deployment

Prerequisites:
- an AWS account;
- a Route 53 hosted zone for your domain;
- an S3 bucket for state;
- OpenTofu 1.8 or later.

1. **State backend.** Copy `envs/prod/backend.hcl.example` to `backend.hcl` and fill it in. Then:
   ```bash
   cd infra/envs/prod
   tofu init -backend-config=backend.hcl
   ```
2. **Registries first**, so there is somewhere to push images:
   ```bash
   tofu apply -target=aws_ecr_repository.this -var domain=example.com -var image_tag=bootstrap
   ```
3. **Build and push** from the repository root:
   ```bash
   for s in api worker dashboard; do docker build --target $s -t <ecr-url>-$s:<sha> . && docker push <ecr-url>-$s:<sha>; done
   ```
4. **Everything else:**
   ```bash
   tofu apply -var domain=example.com -var image_tag=<sha>
   ```
   Add `-var ipinfo_token=…` for ASN and country data.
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

After that, `.github/workflows/deploy.yml` does steps 3–6 on each manual run.

## Cost at MVP scale

About $250–500 a month before the IP vendor, in line with §5.2.5:
- two 0.5 vCPU API tasks, one worker, one dashboard task;
- `db.t4g.medium` Postgres;
- `cache.t4g.small` Valkey;
- one NAT gateway;
- CloudFront.

`multi_az = true` roughly doubles the database and cache line items. Turn it on with the first paying customer.

## Not yet covered

- WAF rules in front of CloudFront.
- Alarms and dashboards. Logs go to CloudWatch; the OpenTelemetry export from §15.10 is still to do.
- A second environment (`envs/staging`, the same modules with smaller sizes).
