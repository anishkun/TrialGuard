variable "environment" {
  description = "prod or staging: names every resource (trialguard-<environment>-…)."
  type        = string
}

variable "domain" {
  description = "Apex domain with a Route 53 hosted zone; serves api., app., js. and docs."
  type        = string
}

variable "image_tag" {
  description = "Tag of the api / worker / dashboard images in ECR (the git SHA in CI)."
  type        = string
}

variable "api_min_tasks" {
  type    = number
  default = 2
}

variable "api_max_tasks" {
  type    = number
  default = 6
}

variable "multi_az" {
  description = "Standby database and a Valkey replica. Turn on with the first paying customer."
  type        = bool
  default     = false
}

variable "ipinfo_token" {
  description = "IPinfo Lite token for the ASN/country database. Optional; without it those rules do not fire."
  type        = string
  default     = ""
  sensitive   = true
}

variable "stripe_secret_key" {
  description = "Stripe secret key (docs/15-architecture.md §15.9). Empty: no self-serve billing, plans are set by hand (design partners)."
  type        = string
  default     = ""
  sensitive   = true
}

variable "stripe_webhook_secret" {
  description = "Signing secret of the Stripe webhook endpoint https://app.<domain>/api/stripe/webhook."
  type        = string
  default     = ""
  sensitive   = true
}

variable "stripe_prices" {
  description = "Stripe price ids: the flat monthly price and the metered overage price of each self-serve plan."
  type = object({
    starter       = string
    starter_usage = string
    growth        = string
    growth_usage  = string
  })
  default = null
}

variable "stripe_meter_event" {
  description = "event_name of the Stripe billing meter the overage prices use."
  type        = string
  default     = "trialguard_evaluations"
}

# --- Sizes (envs/staging passes smaller ones) --------------------------------------------------------

variable "api_cpu" {
  type    = number
  default = 512
}

variable "api_memory" {
  type    = number
  default = 1024
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "cache_node_type" {
  type    = string
  default = "cache.t4g.small"
}

variable "deletion_protection" {
  description = "Protect the database from deletion. Off in staging so it can be torn down."
  type        = bool
  default     = true
}

variable "waf" {
  description = "WAF web ACLs on the API and dashboard distributions."
  type        = bool
  default     = true
}

# --- Observability ------------------------------------------------------------------------------------

variable "otel_endpoint" {
  description = "OTLP/HTTP endpoint for metrics and traces, e.g. Grafana Cloud's https://otlp-gateway-<zone>.grafana.net/otlp. Empty: no export."
  type        = string
  default     = ""
}

variable "otel_headers" {
  description = "OTEL_EXPORTER_OTLP_HEADERS, e.g. \"Authorization=Basic <base64 instance:token>\"."
  type        = string
  default     = ""
  sensitive   = true
}

variable "sentry_dsn" {
  description = "DSN of the error tracker: GlitchTip or Sentry (same SDK). Empty: errors are only logged."
  type        = string
  default     = ""
  sensitive   = true
}

variable "alarm_email" {
  description = "Address subscribed to the alarm topic (confirm the subscription email). Empty: subscribe something else to the alarms_topic output."
  type        = string
  default     = ""
}
