variable "region" {
  description = "AWS region for everything except the us-east-1 parts CloudFront needs."
  type        = string
  default     = "eu-north-1"
}

variable "domain_name" {
  description = "Domain of the status page, e.g. status.example.com."
  type        = string
}

variable "route53_zone_id" {
  description = "Route 53 hosted zone that contains domain_name."
  type        = string
}

variable "alarm_emails" {
  description = "Email addresses that get the alarms."
  type        = list(string)
  default     = []
}

variable "static_egress_ip_enabled" {
  description = "Probe from one fixed IPv4 address (about $7/month)."
  type        = bool
  default     = false
}

variable "flat_rate_plan" {
  description = "CloudFront flat-rate plan tier (FREE, PRO, ...), or null for pay-as-you-go."
  type        = string
  default     = null
}
