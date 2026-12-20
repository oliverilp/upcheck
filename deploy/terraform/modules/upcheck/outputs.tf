output "url" {
  description = "URL of the status page."
  value       = "https://${local.custom_domain ? var.domain_name : aws_cloudfront_distribution.this.domain_name}"
}

output "distribution_id" {
  description = "ID of the CloudFront distribution, for cache invalidations."
  value       = aws_cloudfront_distribution.this.id
}

output "distribution_domain_name" {
  description = "The distribution's *.cloudfront.net domain name."
  value       = aws_cloudfront_distribution.this.domain_name
}

output "web_bucket_name" {
  description = "Bucket that holds the web app and status.json. Upload the web build here when web_dist_path is null."
  value       = aws_s3_bucket.web.id
}

output "checker_function_name" {
  description = "Name of the checker Lambda function."
  value       = aws_lambda_function.checker.function_name
}

output "api_function_name" {
  description = "Name of the API Lambda function."
  value       = aws_lambda_function.api.function_name
}

output "table_name" {
  description = "Name of the DynamoDB table."
  value       = aws_dynamodb_table.this.name
}

output "config_parameter_name" {
  description = "SSM parameter the checker reads config.yaml from."
  value       = local.config_parameter_name
}

output "secrets_parameter_prefix" {
  description = "Prefix of the SecureString parameters the checker reads notifier secrets from."
  value       = local.secrets_prefix
}

output "alarm_topic_arn" {
  description = "ARN of the SNS topic the alarms notify. null when alarms_enabled is false."
  value       = var.alarms_enabled ? aws_sns_topic.alarms[0].arn : null
}

output "web_acl_arn" {
  description = "ARN of the WAF web ACL. null when WAF is off."
  value       = local.waf_enabled ? aws_wafv2_web_acl.this[0].arn : null
}

output "egress_ip" {
  description = "Public IPv4 address the checker's probes come from. null when static_egress_ip_enabled is false."
  value       = var.static_egress_ip_enabled ? aws_eip.nat[0].public_ip : null
}
