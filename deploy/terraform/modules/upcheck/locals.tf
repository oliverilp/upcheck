data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  partition  = data.aws_partition.current.partition
  region     = data.aws_region.current.region

  checker_function_name = "${var.name}-checker"
  api_function_name     = "${var.name}-api"
  status_key            = "status.json"
  checker_timeout       = 30 # probes take at most 15 s; the run ends 2 s before this

  lambda_from_s3 = var.lambda_s3_bucket != null
  custom_domain  = var.domain_name != null && var.route53_zone_id != null # one without the other fails a precondition
  waf_enabled    = var.waf_enabled || var.flat_rate_plan != null

  config_parameter_name = var.config_yaml != null ? aws_ssm_parameter.config[0].name : var.config_parameter_name
  secrets_prefix        = coalesce(var.secrets_parameter_prefix, "/${var.name}/")
  ssm_arn_prefix        = "arn:${local.partition}:ssm:${local.region}:${local.account_id}:parameter"

  # AWS managed CloudFront policies. Managed policies keep the distribution eligible for the
  # Free and Pro flat-rate plans, which don't allow custom ones. IDs are global and fixed:
  # https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html
  # https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-origin-request-policies.html
  # https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-response-headers-policies.html
  cache_policy_caching_optimized            = "658327ea-f89d-4fab-a63d-7e88639e58f6" # CachingOptimized
  cache_policy_origin_cache_control_queries = "4cc15a8a-d715-48a4-82b8-cc0b614638fe" # UseOriginCacheControlHeaders-QueryStrings
  origin_request_policy_all_viewer_no_host  = "b689b0a8-53d0-40ab-baf2-68738e2966ac" # AllViewerExceptHostHeader
  response_headers_policy_security_headers  = "67f7725c-6f97-4210-82d7-5512b31e9d03" # SecurityHeadersPolicy

  # Errors that cross-variable validation can't express on Terraform < 1.9 / OpenTofu < 1.8.
  # Each is checked by a precondition on the resource it concerns.
  artifact_mode_ok = (
    (var.checker_zip_path != null && var.api_zip_path != null && !local.lambda_from_s3 && var.checker_s3_key == null && var.api_s3_key == null) ||
    (local.lambda_from_s3 && var.checker_s3_key != null && var.api_s3_key != null && var.checker_zip_path == null && var.api_zip_path == null)
  )
  config_source_ok = (var.config_yaml == null) != (var.config_parameter_name == null)
  domain_inputs_ok = (var.domain_name == null) == (var.route53_zone_id == null)
}
