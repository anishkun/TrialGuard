# CloudWatch alarms (NFR-6.3). Every alarm notifies one SNS topic; subscribe email, chat or paging
# to it. Application metrics (enrichment latency, cache hit rate, list staleness) are exported over
# OTLP and alerted on in Grafana; these alarms cover what AWS sees plus a few log patterns.

resource "aws_sns_topic" "alarms" {
  name = "${local.name}-alarms"
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarm_actions = [aws_sns_topic.alarms.arn]
  lb_dims       = { LoadBalancer = aws_lb.this.arn_suffix }
  ecs_services  = { api = module.api.service_name, worker = module.worker.service_name, dashboard = module.dashboard.service_name }
}

# --- API (NFR-1.1: p95 < 300 ms, p99 < 800 ms) -----------------------------------------------------------------

resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "${local.name}-api-5xx"
  alarm_description   = "API returned more than 10 server errors in 5 minutes. Clients fail open, so signups continue unscored."
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_Target_5XX_Count"
  dimensions          = merge(local.lb_dims, { TargetGroup = aws_lb_target_group.api.arn_suffix })
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 10
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "api_latency" {
  for_each            = { p95 = 0.3, p99 = 0.8 }
  alarm_name          = "${local.name}-api-latency-${each.key}"
  alarm_description   = "API ${each.key} latency above ${each.value * 1000} ms for 15 minutes (NFR-1.1)."
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  dimensions          = merge(local.lb_dims, { TargetGroup = aws_lb_target_group.api.arn_suffix })
  extended_statistic  = each.key
  period              = 300
  evaluation_periods  = 3
  threshold           = each.value
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "unhealthy" {
  for_each            = { api = aws_lb_target_group.api.arn_suffix, dashboard = aws_lb_target_group.dashboard.arn_suffix }
  alarm_name          = "${local.name}-${each.key}-unhealthy"
  alarm_description   = "A ${each.key} task has failed load balancer health checks for 3 minutes."
  namespace           = "AWS/ApplicationELB"
  metric_name         = "UnHealthyHostCount"
  dimensions          = merge(local.lb_dims, { TargetGroup = each.value })
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 3
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

# --- Tasks ----------------------------------------------------------------------------------------------------

resource "aws_cloudwatch_metric_alarm" "ecs" {
  for_each = merge(
    { for k, v in local.ecs_services : "${k}-cpu" => { service = v, metric = "CPUUtilization" } },
    { for k, v in local.ecs_services : "${k}-memory" => { service = v, metric = "MemoryUtilization" } },
  )
  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = "${each.value.metric} of ${each.value.service} above 85% for 15 minutes."
  namespace           = "AWS/ECS"
  metric_name         = each.value.metric
  dimensions          = { ClusterName = aws_ecs_cluster.this.name, ServiceName = each.value.service }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  threshold           = 85
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

# --- Data stores ------------------------------------------------------------------------------------------------

resource "aws_cloudwatch_metric_alarm" "db_cpu" {
  alarm_name          = "${local.name}-db-cpu"
  alarm_description   = "Postgres CPU above 80% for 15 minutes."
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  dimensions          = { DBInstanceIdentifier = module.data.db_identifier }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  threshold           = 80
  comparison_operator = "GreaterThanThreshold"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "db_storage" {
  alarm_name          = "${local.name}-db-storage"
  alarm_description   = "Postgres has under 5 GB free. Storage autoscaling should have grown it; check max_allocated_storage."
  namespace           = "AWS/RDS"
  metric_name         = "FreeStorageSpace"
  dimensions          = { DBInstanceIdentifier = module.data.db_identifier }
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 5e9
  comparison_operator = "LessThanThreshold"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "cache" {
  for_each            = { cpu = "EngineCPUUtilization", memory = "DatabaseMemoryUsagePercentage" }
  alarm_name          = "${local.name}-valkey-${each.key}"
  alarm_description   = "Valkey ${each.value} above 80% for 15 minutes. Velocity counters and caches degrade before they fail."
  namespace           = "AWS/ElastiCache"
  metric_name         = each.value
  dimensions          = { CacheClusterId = module.data.valkey_primary_node_id }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  threshold           = 80
  comparison_operator = "GreaterThanThreshold"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

# --- Log patterns (pino JSON; the dashboard logs JSON lines too) ----------------------------------------------

locals {
  log_alarms = {
    api-unhandled-errors = {
      log_group   = module.api.log_group_name
      pattern     = "{ $.msg = \"unhandled error\" }"
      period      = 300
      threshold   = 5
      description = "More than 5 unhandled API errors in 5 minutes. Details in the error tracker."
    }
    worker-job-failures = {
      log_group   = module.worker.log_group_name
      pattern     = "{ $.msg = \"job failed\" }"
      period      = 3600
      threshold   = 3
      description = "More than 3 worker job failures in an hour (reference refresh, purge, usage reporting)."
    }
    reference-rejected = {
      log_group   = module.worker.log_group_name
      pattern     = "{ $.msg = \"reference dataset\" && $.status = \"rejected\" }"
      period      = 86400
      threshold   = 0
      description = "A downloaded reference list failed its sanity bounds (§9.9); the previous copy stays in service until someone looks."
    }
    stripe-webhook-failures = {
      log_group   = module.dashboard.log_group_name
      pattern     = "{ $.msg = \"stripe webhook failed\" }"
      period      = 3600
      threshold   = 0
      description = "A Stripe webhook failed. Stripe retries, but a plan change may be pending."
    }
  }
}

resource "aws_cloudwatch_log_metric_filter" "this" {
  for_each       = local.log_alarms
  name           = "${local.name}-${each.key}"
  log_group_name = each.value.log_group
  pattern        = each.value.pattern
  metric_transformation {
    namespace     = "TrialGuard/${var.environment}"
    name          = each.key
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "logs" {
  for_each            = local.log_alarms
  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = each.value.description
  namespace           = "TrialGuard/${var.environment}"
  metric_name         = aws_cloudwatch_log_metric_filter.this[each.key].metric_transformation[0].name
  statistic           = "Sum"
  period              = each.value.period
  evaluation_periods  = 1
  threshold           = each.value.threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}
