# One TrialGuard environment, single region (docs/15-architecture.md §15.10). Called by
# envs/prod and envs/staging with their own sizes. See infra/README.md.

terraform {
  required_version = ">= 1.8"
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      version               = "~> 6.0"
      configuration_aliases = [aws.us_east_1]
    }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
}

locals {
  name   = "trialguard-${var.environment}"
  images = { for s in ["api", "worker", "dashboard"] : s => "${aws_ecr_repository.this[s].repository_url}:${var.image_tag}" }
}

data "aws_route53_zone" "this" {
  name = var.domain
}

module "network" {
  source = "../network"
  name   = local.name
}

# --- Security groups -------------------------------------------------------------------------------------------

data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "alb" {
  name_prefix = "${local.name}-alb-"
  description = "Load balancer: HTTPS from CloudFront only"
  vpc_id      = module.network.vpc_id
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_ingress_rule" "alb_https" {
  security_group_id = aws_security_group.alb.id
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "alb" {
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 8080
}

resource "aws_security_group" "app" {
  name_prefix = "${local.name}-app-"
  description = "Service tasks"
  vpc_id      = module.network.vpc_id
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_ingress_rule" "app_from_alb" {
  security_group_id            = aws_security_group.app.id
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 8080
}

resource "aws_vpc_security_group_egress_rule" "app" {
  security_group_id = aws_security_group.app.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

module "data" {
  source                    = "../data"
  name                      = local.name
  vpc_id                    = module.network.vpc_id
  private_subnet_ids        = module.network.private_subnet_ids
  client_security_group_ids = [aws_security_group.app.id]
  multi_az                  = var.multi_az
  db_instance_class         = var.db_instance_class
  cache_node_type           = var.cache_node_type
  deletion_protection       = var.deletion_protection
}

# --- Images -------------------------------------------------------------------------------------------------------

resource "aws_ecr_repository" "this" {
  for_each             = toset(["api", "worker", "dashboard"])
  name                 = "${local.name}-${each.key}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 30 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 30 }
      action       = { type = "expire" }
    }]
  })
}

# --- Secrets ------------------------------------------------------------------------------------------------------

resource "random_password" "db" {
  for_each = toset(["api", "worker", "dashboard"])
  length   = 40
  special  = false
}

resource "random_password" "auth" {
  length  = 64
  special = false
}

locals {
  db_role = { api = "tg_api", worker = "tg_worker", dashboard = "tg_dashboard" }
  secret_values = merge(
    { for s, role in local.db_role : "database-url-${s}" => "postgres://${role}:${random_password.db[s].result}@${module.data.db_address}:5432/${module.data.db_name}?sslmode=require" },
    { for s in keys(local.db_role) : "db-password-${s}" => random_password.db[s].result },
    { "valkey-url" = module.data.valkey_url, "better-auth-secret" = random_password.auth.result },
    var.ipinfo_token == "" ? {} : { "ipinfo-token" = var.ipinfo_token },
    var.stripe_secret_key == "" ? {} : { "stripe-secret-key" = var.stripe_secret_key, "stripe-webhook-secret" = var.stripe_webhook_secret },
    var.otel_headers == "" ? {} : { "otel-headers" = var.otel_headers },
    var.sentry_dsn == "" ? {} : { "sentry-dsn" = var.sentry_dsn },
  )
  # Billing is on when a Stripe key is set. The dashboard also needs the prices to offer checkout.
  stripe_secrets = var.stripe_secret_key == "" ? [] : ["stripe-secret-key", "stripe-webhook-secret"]
  stripe_prices = var.stripe_prices == null ? {} : {
    STRIPE_PRICE_STARTER       = var.stripe_prices.starter
    STRIPE_PRICE_STARTER_USAGE = var.stripe_prices.starter_usage
    STRIPE_PRICE_GROWTH        = var.stripe_prices.growth
    STRIPE_PRICE_GROWTH_USAGE  = var.stripe_prices.growth_usage
  }
}

resource "aws_secretsmanager_secret" "this" {
  for_each                = nonsensitive(toset(keys(local.secret_values)))
  name_prefix             = "${local.name}/${each.key}-"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "this" {
  for_each      = aws_secretsmanager_secret.this
  secret_id     = each.value.id
  secret_string = local.secret_values[each.key]
}

locals {
  secret = { for k, s in aws_secretsmanager_secret.this : k => s.arn }

  # Telemetry for every service (packages/telemetry): OTLP export and error reporting, each only
  # when configured. TG_RELEASE tags errors with the deployed image.
  observability_env = merge(
    { TG_ENVIRONMENT = var.environment, TG_RELEASE = var.image_tag },
    var.otel_endpoint == "" ? {} : { OTEL_EXPORTER_OTLP_ENDPOINT = var.otel_endpoint },
  )
  observability_secrets = merge(
    nonsensitive(var.otel_headers != "") ? { OTEL_EXPORTER_OTLP_HEADERS = local.secret["otel-headers"] } : {},
    nonsensitive(var.sentry_dsn != "") ? { SENTRY_DSN = local.secret["sentry-dsn"] } : {},
  )
}

# --- Load balancer -------------------------------------------------------------------------------------------------

resource "aws_acm_certificate" "origin" {
  domain_name               = var.domain
  subject_alternative_names = ["*.${var.domain}"]
  validation_method         = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "origin_validation" {
  for_each        = { for o in aws_acm_certificate.origin.domain_validation_options : o.domain_name => o }
  zone_id         = data.aws_route53_zone.this.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "origin" {
  certificate_arn         = aws_acm_certificate.origin.arn
  validation_record_fqdns = [for r in aws_route53_record.origin_validation : r.fqdn]
}

resource "aws_lb" "this" {
  name                       = local.name
  load_balancer_type         = "application"
  subnets                    = module.network.public_subnet_ids
  security_groups            = [aws_security_group.alb.id]
  drop_invalid_header_fields = true
  idle_timeout               = 30
}

resource "aws_lb_target_group" "api" {
  name_prefix          = "tgapi-"
  port                 = 8080
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = module.network.vpc_id
  deregistration_delay = 20
  health_check {
    path                = "/health"
    matcher             = "200"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    interval            = 15
  }
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_lb_target_group" "dashboard" {
  name_prefix          = "tgdsh-"
  port                 = 3000
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = module.network.vpc_id
  deregistration_delay = 20
  health_check {
    path    = "/login"
    matcher = "200"
  }
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.origin.certificate_arn
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }
}

resource "aws_lb_listener_rule" "route" {
  for_each     = { api = aws_lb_target_group.api.arn, app = aws_lb_target_group.dashboard.arn }
  listener_arn = aws_lb_listener.https.arn
  priority     = each.key == "api" ? 10 : 20
  action {
    type             = "forward"
    target_group_arn = each.value
  }
  condition {
    host_header {
      values = ["origin-${each.key}.${var.domain}"]
    }
  }
}

resource "aws_route53_record" "origin" {
  for_each = toset(["api", "app"])
  zone_id  = data.aws_route53_zone.this.zone_id
  name     = "origin-${each.key}.${var.domain}"
  type     = "A"
  alias {
    name                   = aws_lb.this.dns_name
    zone_id                = aws_lb.this.zone_id
    evaluate_target_health = true
  }
}

module "edge" {
  source    = "../edge"
  providers = { aws = aws, aws.us_east_1 = aws.us_east_1 }
  name      = local.name
  domain    = var.domain
  zone_id   = data.aws_route53_zone.this.zone_id
  waf       = var.waf
  alb_origins = {
    api = "origin-api.${var.domain}"
    app = "origin-app.${var.domain}"
  }
}

# --- IAM for the applications ----------------------------------------------------------------------------------------

locals {
  # Tenant keys can only be used with TrialGuard's encryption context (packages/crypto/src/aws-kms.ts).
  kms_condition = { StringEquals = { "kms:EncryptionContext:purpose" = "trialguard-tenant-key" } }
}

data "aws_iam_policy_document" "api" {
  statement {
    actions   = ["kms:Decrypt"]
    resources = [module.data.tenant_key_arn]
    condition {
      test     = "StringEquals"
      variable = "kms:EncryptionContext:purpose"
      values   = ["trialguard-tenant-key"]
    }
  }
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${module.data.reference_bucket_arn}/reference/*"]
  }
  statement {
    actions   = ["s3:ListBucket"]
    resources = [module.data.reference_bucket_arn]
  }
}

data "aws_iam_policy_document" "worker" {
  statement {
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["${module.data.reference_bucket_arn}/reference/*"]
  }
  statement {
    actions   = ["s3:ListBucket"]
    resources = [module.data.reference_bucket_arn]
  }
}

data "aws_iam_policy_document" "dashboard" {
  statement {
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [module.data.tenant_key_arn]
    condition {
      test     = "StringEquals"
      variable = "kms:EncryptionContext:purpose"
      values   = ["trialguard-tenant-key"]
    }
  }
}

# --- Services -----------------------------------------------------------------------------------------------------------

resource "aws_ecs_cluster" "this" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

locals {
  service_common = {
    cluster_arn        = aws_ecs_cluster.this.arn
    cluster_name       = aws_ecs_cluster.this.name
    subnet_ids         = module.network.private_subnet_ids
    security_group_ids = [aws_security_group.app.id]
  }
}

module "api" {
  source             = "../service"
  name               = "${local.name}-api"
  cluster_arn        = local.service_common.cluster_arn
  cluster_name       = local.service_common.cluster_name
  subnet_ids         = local.service_common.subnet_ids
  security_group_ids = local.service_common.security_group_ids
  image              = local.images.api
  cpu                = var.api_cpu
  memory             = var.api_memory
  desired_count      = var.api_min_tasks
  autoscale_max      = var.api_max_tasks
  port               = 8080
  target_group_arn   = aws_lb_target_group.api.arn
  environment = merge({
    NODE_ENV            = "production"
    LOG_LEVEL           = "info"
    TRUST_PROXY         = "2" # CloudFront, then the load balancer
    TG_DATA_DIR         = "/tmp/reference"
    TG_REFERENCE_BUCKET = module.data.reference_bucket
    TG_KMS_KEY_ID       = module.data.tenant_key_arn
  }, local.observability_env)
  secrets          = merge({ DATABASE_URL = local.secret["database-url-api"], VALKEY_URL = local.secret["valkey-url"] }, local.observability_secrets)
  secret_arns      = concat([local.secret["database-url-api"], local.secret["valkey-url"]], values(local.observability_secrets))
  task_policy_json = data.aws_iam_policy_document.api.json
}

module "worker" {
  source             = "../service"
  name               = "${local.name}-worker"
  cluster_arn        = local.service_common.cluster_arn
  cluster_name       = local.service_common.cluster_name
  subnet_ids         = local.service_common.subnet_ids
  security_group_ids = local.service_common.security_group_ids
  image              = local.images.worker
  cpu                = 256
  memory             = 512
  desired_count      = 1
  environment = merge({
    NODE_ENV            = "production"
    TG_DATA_DIR         = "/tmp/reference"
    TG_REFERENCE_BUCKET = module.data.reference_bucket
    STRIPE_METER_EVENT  = var.stripe_meter_event
  }, local.observability_env)
  secrets = merge(
    local.observability_secrets,
    { DATABASE_URL = local.secret["database-url-worker"], VALKEY_URL = local.secret["valkey-url"] },
    var.ipinfo_token == "" ? {} : { IPINFO_TOKEN = local.secret["ipinfo-token"] },
    var.stripe_secret_key == "" ? {} : { STRIPE_SECRET_KEY = local.secret["stripe-secret-key"] },
  )
  secret_arns = concat(
    values(local.observability_secrets),
    [local.secret["database-url-worker"], local.secret["valkey-url"]],
    var.ipinfo_token == "" ? [] : [local.secret["ipinfo-token"]],
    var.stripe_secret_key == "" ? [] : [local.secret["stripe-secret-key"]],
  )
  task_policy_json = data.aws_iam_policy_document.worker.json
}

module "dashboard" {
  source             = "../service"
  name               = "${local.name}-dashboard"
  cluster_arn        = local.service_common.cluster_arn
  cluster_name       = local.service_common.cluster_name
  subnet_ids         = local.service_common.subnet_ids
  security_group_ids = local.service_common.security_group_ids
  image              = local.images.dashboard
  cpu                = 512
  memory             = 1024
  desired_count      = 1
  port               = 3000
  target_group_arn   = aws_lb_target_group.dashboard.arn
  environment = merge({
    NODE_ENV           = "production"
    BETTER_AUTH_URL    = "https://app.${var.domain}"
    TG_PUBLIC_API_BASE = "https://api.${var.domain}"
    TG_DOCS_URL        = "https://docs.${var.domain}"
    TG_KMS_KEY_ID      = module.data.tenant_key_arn
  }, local.stripe_prices, local.observability_env)
  secrets = merge(
    local.observability_secrets,
    { DATABASE_URL = local.secret["database-url-dashboard"], BETTER_AUTH_SECRET = local.secret["better-auth-secret"] },
    var.stripe_secret_key == "" ? {} : { STRIPE_SECRET_KEY = local.secret["stripe-secret-key"], STRIPE_WEBHOOK_SECRET = local.secret["stripe-webhook-secret"] },
  )
  secret_arns = concat(
    values(local.observability_secrets),
    [local.secret["database-url-dashboard"], local.secret["better-auth-secret"]],
    [for s in local.stripe_secrets : local.secret[s]],
  )
  task_policy_json = data.aws_iam_policy_document.dashboard.json
}

# One-off: `aws ecs run-task` with this task definition before each deploy (infra/README.md).
# Applies migrations as the owner, then creates or updates the three service login roles.
module "migrate" {
  source             = "../service"
  name               = "${local.name}-migrate"
  cluster_arn        = local.service_common.cluster_arn
  cluster_name       = local.service_common.cluster_name
  subnet_ids         = local.service_common.subnet_ids
  security_group_ids = local.service_common.security_group_ids
  image              = local.images.worker
  cpu                = 256
  memory             = 512
  desired_count      = 0
  command            = ["node", "--import", "tsx", "../../packages/db/src/cli/migrate.ts"]
  environment        = { DB_HOST = module.data.db_address, DB_NAME = module.data.db_name }
  secrets = {
    DB_OWNER_USER            = "${module.data.db_master_secret_arn}:username::"
    DB_OWNER_PASSWORD        = "${module.data.db_master_secret_arn}:password::"
    TG_API_DB_PASSWORD       = local.secret["db-password-api"]
    TG_WORKER_DB_PASSWORD    = local.secret["db-password-worker"]
    TG_DASHBOARD_DB_PASSWORD = local.secret["db-password-dashboard"]
  }
  secret_arns = [
    module.data.db_master_secret_arn,
    local.secret["db-password-api"],
    local.secret["db-password-worker"],
    local.secret["db-password-dashboard"],
  ]
}
