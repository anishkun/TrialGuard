variable "region" {
  description = "Single disclosed region (NFR-4.5). EU by default; switching to us-east-1 is this one value."
  type        = string
  default     = "eu-central-1"
}

variable "environment" {
  type    = string
  default = "prod"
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
