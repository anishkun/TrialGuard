# TrialGuard staging: the production stack at the smallest sizes, torn down freely (docs/15-architecture.md §15.10).
# Everything is in modules/stack; this root only chooses the region, state and sizes. See infra/README.md.

terraform {
  required_version = ">= 1.8"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
  # Partial configuration: `tofu init -backend-config=backend.hcl` (bucket, key, region, use_lockfile).
  backend "s3" {}
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "trialguard", Environment = "staging", ManagedBy = "opentofu" }
  }
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags {
    tags = { Project = "trialguard", Environment = "staging", ManagedBy = "opentofu" }
  }
}

module "stack" {
  source    = "../../modules/stack"
  providers = { aws = aws, aws.us_east_1 = aws.us_east_1 }

  environment           = "staging"
  domain                = var.domain
  image_tag             = var.image_tag
  api_min_tasks         = var.api_min_tasks
  api_max_tasks         = var.api_max_tasks
  multi_az              = var.multi_az
  ipinfo_token          = var.ipinfo_token
  stripe_secret_key     = var.stripe_secret_key
  stripe_webhook_secret = var.stripe_webhook_secret
  stripe_prices         = var.stripe_prices
  stripe_meter_event    = var.stripe_meter_event
  otel_endpoint         = var.otel_endpoint
  otel_headers          = var.otel_headers
  sentry_dsn            = var.sentry_dsn
  alarm_email           = var.alarm_email

  # Smallest sizes that still run the whole system; no deletion protection, no WAF.
  api_cpu             = 256
  api_memory          = 512
  db_instance_class   = "db.t4g.micro"
  cache_node_type     = "cache.t4g.micro"
  deletion_protection = false
  waf                 = false
}
