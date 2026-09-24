output "ecr_repositories" {
  value = module.stack.ecr_repositories
}

output "cluster" {
  value = module.stack.cluster
}

output "migrate_task_definition" {
  value = module.stack.migrate_task_definition
}

output "service_subnets" {
  value = module.stack.service_subnets
}

output "service_security_group" {
  value = module.stack.service_security_group
}

output "static_buckets" {
  value = module.stack.static_buckets
}

output "static_distribution_ids" {
  value = module.stack.static_distribution_ids
}

output "urls" {
  value = module.stack.urls
}

output "alarms_topic" {
  value = module.stack.alarms_topic
}
