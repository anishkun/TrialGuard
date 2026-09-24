variable "region" {
  description = "Single disclosed region (NFR-4.5). EU by default; switching to us-east-1 is this one value."
  type        = string
  default     = "eu-central-1"
}

variable "domain" {
  description = "Domain with a Route 53 hosted zone; serves api., app., js. and docs. Use a delegated subdomain for staging, e.g. staging.example.com."
  type        = string
}

variable "image_tag" {
  description = "Tag of the api / worker / dashboard images in ECR (the git SHA in CI)."
  type        = string
}

variable "api_min_tasks" {
  type    = number
  default = 1
}

variable "api_max_tasks" {
  type    = number
  default = 2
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
  description = "Stripe secret key (docs/15-architecture.md §15.9). Empty: no self-serve billing, plans are set by hand. Use a test-mode key in staging."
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

variable "otel_endpoint" {
  description = "OTLP/HTTP endpoint for metrics and traces (Grafana Cloud or a collector). Empty: no export."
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
  description = "Address subscribed to the alarm topic. Empty: subscribe something to the alarms_topic output instead."
  type        = string
  default     = ""
}
