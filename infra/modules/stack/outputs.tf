output "ecr_repositories" {
  value = { for k, r in aws_ecr_repository.this : k => r.repository_url }
}

output "cluster" {
  value = aws_ecs_cluster.this.name
}

output "migrate_task_definition" {
  value = module.migrate.task_definition_arn
}

output "service_subnets" {
  value = module.network.private_subnet_ids
}

output "service_security_group" {
  value = aws_security_group.app.id
}

output "static_buckets" {
  description = "Upload targets: js (the SDK bundle) and docs (the built site)."
  value       = module.edge.static_buckets
}

output "static_distribution_ids" {
  value = module.edge.static_distribution_ids
}

output "urls" {
  value = {
    api  = "https://api.${var.domain}"
    app  = "https://app.${var.domain}"
    js   = "https://js.${var.domain}/v1/trialguard.js"
    docs = "https://docs.${var.domain}"
  }
}

output "alarms_topic" {
  description = "SNS topic every CloudWatch alarm notifies (subscribe chat or paging here)."
  value       = aws_sns_topic.alarms.arn
}
