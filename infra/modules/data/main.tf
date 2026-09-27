# Stateful services (docs/15-architecture.md §15.10): Postgres 16 (RDS), Valkey 8 (ElastiCache),
# the KMS key that wraps every tenant's data keys, and the reference-data bucket.

terraform {
  required_providers {
    aws    = { source = "hashicorp/aws" }
    random = { source = "hashicorp/random" }
  }
}

variable "name" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "private_subnet_ids" {
  type = list(string)
}

variable "client_security_group_ids" {
  description = "Security groups allowed to reach Postgres and Valkey (the ECS tasks)."
  type        = list(string)
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "cache_node_type" {
  type    = string
  default = "cache.t4g.small"
}

variable "multi_az" {
  description = "Standby database and a Valkey replica. Turn on with the first paying customer (NFR-2)."
  type        = bool
  default     = false
}

variable "deletion_protection" {
  type    = bool
  default = true
}

# --- Tenant key-encryption key ---------------------------------------------------------------------

resource "aws_kms_key" "tenant" {
  description             = "${var.name}: wraps per-tenant salts, data keys and token secrets"
  enable_key_rotation     = true
  deletion_window_in_days = 30
}

resource "aws_kms_alias" "tenant" {
  name          = "alias/${var.name}-tenant-keys"
  target_key_id = aws_kms_key.tenant.key_id
}

# --- Postgres ------------------------------------------------------------------------------------------

resource "aws_security_group" "db" {
  name_prefix = "${var.name}-db-"
  description = "Postgres, reachable only from the service tasks"
  vpc_id      = var.vpc_id
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_ingress_rule" "db" {
  for_each                     = toset(var.client_security_group_ids)
  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.private_subnet_ids
}

resource "aws_db_parameter_group" "this" {
  name_prefix = "${var.name}-pg16-"
  family      = "postgres16"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "500"
  }
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_db_instance" "this" {
  identifier                   = var.name
  engine                       = "postgres"
  engine_version               = "16"
  instance_class               = var.db_instance_class
  allocated_storage            = 50
  max_allocated_storage        = 500
  storage_type                 = "gp3"
  storage_encrypted            = true
  db_name                      = "trialguard"
  username                     = "tg_owner"
  manage_master_user_password  = true # the owner password lives only in Secrets Manager
  multi_az                     = var.multi_az
  db_subnet_group_name         = aws_db_subnet_group.this.name
  vpc_security_group_ids       = [aws_security_group.db.id]
  parameter_group_name         = aws_db_parameter_group.this.name
  backup_retention_period      = 14 # point-in-time recovery window (NFR-2.3)
  backup_window                = "02:00-03:00"
  maintenance_window           = "sun:03:30-sun:04:30"
  auto_minor_version_upgrade   = true
  copy_tags_to_snapshot        = true
  deletion_protection          = var.deletion_protection
  skip_final_snapshot          = false
  final_snapshot_identifier    = "${var.name}-final"
  performance_insights_enabled = true
  apply_immediately            = false
}

# --- Valkey ----------------------------------------------------------------------------------------------

resource "aws_security_group" "cache" {
  name_prefix = "${var.name}-cache-"
  description = "Valkey, reachable only from the service tasks"
  vpc_id      = var.vpc_id
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_ingress_rule" "cache" {
  for_each                     = toset(var.client_security_group_ids)
  security_group_id            = aws_security_group.cache.id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
}

resource "aws_elasticache_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.private_subnet_ids
}

resource "random_password" "valkey" {
  length  = 64
  special = false
}

resource "aws_elasticache_replication_group" "this" {
  replication_group_id       = var.name
  description                = "${var.name}: velocity counters, client tokens, caches, job queues"
  engine                     = "valkey"
  engine_version             = "8.0"
  node_type                  = var.cache_node_type
  num_cache_clusters         = var.multi_az ? 2 : 1
  automatic_failover_enabled = var.multi_az
  multi_az_enabled           = var.multi_az
  port                       = 6379
  parameter_group_name       = "default.valkey8"
  subnet_group_name          = aws_elasticache_subnet_group.this.name
  security_group_ids         = [aws_security_group.cache.id]
  transit_encryption_enabled = true
  at_rest_encryption_enabled = true
  auth_token                 = random_password.valkey.result
  snapshot_retention_limit   = 1
}

# --- Reference data (worker publishes, API tasks sync) ------------------------------------------------------

resource "aws_s3_bucket" "reference" {
  bucket_prefix = "${var.name}-reference-"
}

resource "aws_s3_bucket_public_access_block" "reference" {
  bucket                  = aws_s3_bucket.reference.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "reference" {
  bucket = aws_s3_bucket.reference.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# --- Outputs --------------------------------------------------------------------------------------------------

output "db_address" {
  value = aws_db_instance.this.address
}

output "db_name" {
  value = aws_db_instance.this.db_name
}

output "db_master_secret_arn" {
  description = "Secrets Manager secret holding the owner role's credentials (JSON: username, password)."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}

output "valkey_url" {
  value     = "rediss://:${random_password.valkey.result}@${aws_elasticache_replication_group.this.primary_endpoint_address}:6379"
  sensitive = true
}

output "tenant_key_arn" {
  value = aws_kms_key.tenant.arn
}

output "tenant_key_alias" {
  value = aws_kms_alias.tenant.name
}

output "reference_bucket" {
  value = aws_s3_bucket.reference.bucket
}

output "reference_bucket_arn" {
  value = aws_s3_bucket.reference.arn
}

output "db_identifier" {
  value = aws_db_instance.this.identifier
}

output "valkey_primary_node_id" {
  description = "Cache cluster id of the first node, which holds the primary at creation."
  value       = "${aws_elasticache_replication_group.this.replication_group_id}-001"
}
