variable "region" {
  description = "AWS region for everything except the us-east-1 parts CloudFront needs."
  type        = string
  default     = "eu-north-1"
}

variable "alarm_emails" {
  description = "Email addresses that get the alarms."
  type        = list(string)
  default     = []
}
