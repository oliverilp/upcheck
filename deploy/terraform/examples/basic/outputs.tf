output "url" {
  description = "URL of the status page."
  value       = module.upcheck.url
}

output "distribution_id" {
  description = "ID of the CloudFront distribution."
  value       = module.upcheck.distribution_id
}

output "secrets_parameter_prefix" {
  description = "Where to put the notifier secrets."
  value       = module.upcheck.secrets_parameter_prefix
}
