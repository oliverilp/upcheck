# --- General -----------------------------------------------------------------------------------

variable "name" {
  description = "Prefix for every resource name (functions, table, bucket, distribution comment, alarms). Lowercase letters, digits and hyphens, 2-31 characters."
  type        = string
  default     = "upcheck"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,29}[a-z0-9]$", var.name))
    error_message = "name must be 2-31 characters of a-z, 0-9 and -, start with a letter and not end with a hyphen."
  }
}

variable "tags" {
  description = "Tags added to every resource that supports them."
  type        = map(string)
  default     = {}
}

variable "permissions_boundary_arn" {
  description = "ARN of an IAM policy to set as the permissions boundary of the module's roles, e.g. when the deploying identity may only manage roles that have one. It must allow what the roles need (checker.tf, api.tf)."
  type        = string
  default     = null
}

# --- Release artifacts -------------------------------------------------------------------------

variable "checker_zip_path" {
  description = "Local path to checker.zip from an upcheck release. Set this and api_zip_path, or use lambda_s3_bucket with the *_s3_key variables."
  type        = string
  default     = null
}

variable "api_zip_path" {
  description = "Local path to api.zip from an upcheck release."
  type        = string
  default     = null
}

variable "lambda_s3_bucket" {
  description = "S3 bucket (in this region) holding the release zips, as an alternative to the *_zip_path variables."
  type        = string
  default     = null
}

variable "checker_s3_key" {
  description = "Key of checker.zip in lambda_s3_bucket. Use a versioned key (e.g. v1.2.0/checker.zip) so a new release updates the function."
  type        = string
  default     = null
}

variable "api_s3_key" {
  description = "Key of api.zip in lambda_s3_bucket."
  type        = string
  default     = null
}

variable "web_dist_path" {
  description = "Local directory holding the extracted web.tar.gz (index.html, assets/). Every file is uploaded to the site bucket, except status.json. null skips the upload, e.g. when another tool syncs the bucket."
  type        = string
  default     = null
}

# --- Configuration and secrets -----------------------------------------------------------------

variable "config_yaml" {
  description = "The contents of config.yaml (endpoints, alerting, site branding); see config.example.yaml. Stored in the SSM String parameter `/NAME/config` (NAME is var.name), which the checker reads on every run. It holds no secrets, but endpoint URLs end up in Terraform state. Set this or config_parameter_name."
  type        = string
  default     = null

  validation {
    condition     = var.config_yaml == null || length(coalesce(var.config_yaml, "x")) <= 8192
    error_message = "config_yaml must be at most 8 KB (the SSM Advanced tier limit)."
  }
}

variable "config_parameter_name" {
  description = "Name of an existing SSM parameter holding config.yaml, managed outside this module. Use instead of config_yaml."
  type        = string
  default     = null
}

variable "secrets_parameter_prefix" {
  description = "Prefix of the notifier secrets: SecureString parameters named `PREFIX` + telegram-bot-token, telegram-chat-id or discord-webhook-url. Create them yourself (aws ssm put-parameter); only names pass through Terraform, never values. Defaults to `/NAME/`."
  type        = string
  default     = null

  validation {
    condition     = var.secrets_parameter_prefix == null || can(regex("^/([A-Za-z0-9_.-]+/)+$", coalesce(var.secrets_parameter_prefix, "/x/")))
    error_message = "secrets_parameter_prefix must start and end with a slash, e.g. /upcheck/."
  }
}

variable "secrets_kms_key_arn" {
  description = "ARN of the customer-managed KMS key that encrypts the secret parameters. Leave null for the default aws/ssm key, which needs no extra grant."
  type        = string
  default     = null
}

# --- Checker -----------------------------------------------------------------------------------

variable "check_interval_minutes" {
  description = "Minutes between checker runs (EventBridge Scheduler). The checker-stopped alarm assumes at most 5."
  type        = number
  default     = 1

  validation {
    condition     = var.check_interval_minutes >= 1 && var.check_interval_minutes <= 5 && floor(var.check_interval_minutes) == var.check_interval_minutes
    error_message = "check_interval_minutes must be a whole number from 1 to 5."
  }
}

variable "checker_memory_mb" {
  description = "Memory of the checker Lambda. 128 MB slows TLS handshakes enough to distort latency."
  type        = number
  default     = 256

  validation {
    condition     = var.checker_memory_mb >= 128 && var.checker_memory_mb <= 3008
    error_message = "checker_memory_mb must be between 128 and 3008."
  }
}

variable "checker_reserved_concurrency" {
  description = "Reserved concurrency of the checker: 1 keeps runs from overlapping. null leaves it unreserved, for new accounts whose concurrency quota is too low to reserve any."
  type        = number
  default     = 1

  validation {
    condition     = var.checker_reserved_concurrency == null || var.checker_reserved_concurrency == 1
    error_message = "checker_reserved_concurrency must be 1 or null."
  }
}

# --- API ---------------------------------------------------------------------------------------

variable "api_memory_mb" {
  description = "Memory of the API Lambda."
  type        = number
  default     = 128

  validation {
    condition     = var.api_memory_mb >= 128 && var.api_memory_mb <= 3008
    error_message = "api_memory_mb must be between 128 and 3008."
  }
}

variable "api_reserved_concurrency" {
  description = "Reserved concurrency of the API Lambda: a hard cap on its cost if the CloudFront cache is bypassed. null leaves it unreserved (see checker_reserved_concurrency)."
  type        = number
  default     = 3

  validation {
    condition     = var.api_reserved_concurrency == null || coalesce(var.api_reserved_concurrency, 1) >= 1
    error_message = "api_reserved_concurrency must be at least 1, or null."
  }
}

# --- Data --------------------------------------------------------------------------------------

variable "table_read_capacity" {
  description = "Provisioned read capacity of the DynamoDB table. Provisioned capacity caps the cost; the free tier covers 25."
  type        = number
  default     = 5

  validation {
    condition     = var.table_read_capacity >= 1 && var.table_read_capacity <= 1000
    error_message = "table_read_capacity must be between 1 and 1000."
  }
}

variable "table_write_capacity" {
  description = "Provisioned write capacity of the DynamoDB table. Each endpoint costs about 4 writes per run, so 5 covers the 50-endpoint maximum at one run a minute."
  type        = number
  default     = 5

  validation {
    condition     = var.table_write_capacity >= 1 && var.table_write_capacity <= 1000
    error_message = "table_write_capacity must be between 1 and 1000."
  }
}

variable "point_in_time_recovery_enabled" {
  description = "Continuous backups of the table (35 days). The table holds a few MB, so this costs cents."
  type        = bool
  default     = true
}

variable "deletion_protection_enabled" {
  description = "Protect the table (a year of history) from deletion. Set false before destroying the module."
  type        = bool
  default     = true
}

# --- Web and DNS -------------------------------------------------------------------------------

variable "price_class" {
  description = "CloudFront price class. Ignored with flat_rate_plan, which uses PriceClass_All."
  type        = string
  default     = "PriceClass_100"

  validation {
    condition     = contains(["PriceClass_100", "PriceClass_200", "PriceClass_All"], var.price_class)
    error_message = "price_class must be PriceClass_100, PriceClass_200 or PriceClass_All."
  }
}

variable "web_bucket_force_destroy" {
  description = "Let terraform destroy delete the site bucket even though it holds objects."
  type        = bool
  default     = false
}

variable "domain_name" {
  description = "Custom hostname for the status page, e.g. status.example.com. Needs route53_zone_id. null serves it on the *.cloudfront.net domain."
  type        = string
  default     = null
}

variable "route53_zone_id" {
  description = "ID of the public Route 53 hosted zone for domain_name. The module validates an ACM certificate there and adds alias A/AAAA records."
  type        = string
  default     = null
}

# --- WAF and pricing plan ----------------------------------------------------------------------

variable "waf_enabled" {
  description = "Attach a WAF web ACL with a per-IP rate limit. Off by default: outside a flat-rate plan it costs about $6/month plus $0.60 per million requests (from February 2027, about $7.30/month per protected distribution). Always on with flat_rate_plan, which includes it."
  type        = bool
  default     = false
}

variable "waf_api_rate_limit" {
  description = "Requests allowed per client IP in any 5-minute window before WAF blocks it. Counts every path, not only /api/*: the Free plan can't filter by path."
  type        = number
  default     = 300

  validation {
    condition     = var.waf_api_rate_limit >= 10 && var.waf_api_rate_limit <= 2000000000
    error_message = "waf_api_rate_limit must be between 10 and 2,000,000,000."
  }
}

variable "flat_rate_plan" {
  description = "Subscribe the distribution to a CloudFront flat-rate pricing plan: FREE, PRO, BUSINESS or PREMIUM. null stays on pay-as-you-go. A plan needs a web ACL, so it turns WAF on. While subscribed the distribution can't be deleted until the billing cycle ends."
  type        = string
  default     = null

  validation {
    condition     = var.flat_rate_plan == null || contains(["FREE", "PRO", "BUSINESS", "PREMIUM"], coalesce(var.flat_rate_plan, "FREE"))
    error_message = "flat_rate_plan must be FREE, PRO, BUSINESS, PREMIUM or null."
  }
}

variable "flat_rate_plan_approval_mode" {
  description = "MANUAL leaves a paid plan pending until you approve it in the console; IMMEDIATE starts it (and its charges) at once. FREE always starts at once. Changing it replaces the subscription."
  type        = string
  default     = "MANUAL"

  validation {
    condition     = contains(["MANUAL", "IMMEDIATE"], var.flat_rate_plan_approval_mode)
    error_message = "flat_rate_plan_approval_mode must be MANUAL or IMMEDIATE."
  }
}

# --- Static egress IP --------------------------------------------------------------------------

variable "static_egress_ip_enabled" {
  description = "Run the checker in a VPC behind a NAT instance (fck-nat) with an Elastic IP, so monitored services can allowlist one address. Adds about $7/month (t4g.nano + public IPv4). Single AZ: if it fails, checks fail and the alarms fire."
  type        = bool
  default     = false
}

variable "egress_vpc_cidr" {
  description = "CIDR of the VPC created for the static egress IP. Split into a public and a private half."
  type        = string
  default     = "10.42.0.0/24"

  validation {
    condition     = can(cidrsubnet(var.egress_vpc_cidr, 1, 1)) && tonumber(split("/", var.egress_vpc_cidr)[1]) <= 27
    error_message = "egress_vpc_cidr must be an IPv4 CIDR of /27 or larger."
  }
}

variable "egress_availability_zone" {
  description = "Availability zone of the egress subnets. null picks the first zone, alphabetically, that offers egress_nat_instance_type."
  type        = string
  default     = null
}

variable "egress_nat_instance_type" {
  description = "Instance type of the NAT instance. Must be arm64 (Graviton) unless egress_nat_ami_id points at an x86 image."
  type        = string
  default     = "t4g.nano"
}

variable "egress_nat_ami_id" {
  description = "AMI of the NAT instance. null uses the latest fck-nat Amazon Linux 2023 arm64 image (https://fck-nat.dev). Later AMI releases don't replace a running instance."
  type        = string
  default     = null
}

# --- Logs and alarms ---------------------------------------------------------------------------

variable "log_retention_days" {
  description = "Retention of the Lambda log groups."
  type        = number
  default     = 7

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.log_retention_days)
    error_message = "log_retention_days must be a CloudWatch Logs retention value (1, 3, 5, 7, 14, 30, 60, 90, ...)."
  }
}

variable "alarms_enabled" {
  description = "Create the SNS topic and the CloudWatch alarms (checker stopped, checker errors, API throttles, DynamoDB throttles)."
  type        = bool
  default     = true
}

variable "alarm_emails" {
  description = "Email addresses subscribed to the alarm topic. Each must confirm the subscription from AWS's email."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for e in var.alarm_emails : can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", e))])
    error_message = "alarm_emails must be email addresses."
  }
}
