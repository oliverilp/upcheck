output "url" {
  description = "URL of the status page."
  value       = module.upcheck.url
}

output "distribution_id" {
  description = "ID of the CloudFront distribution."
  value       = module.upcheck.distribution_id
}

output "egress_ip" {
  description = "Address the probes come from, to allowlist. null without a static egress IP."
  value       = module.upcheck.egress_ip
}

output "secrets_parameter_prefix" {
  description = "Where to put the notifier secrets."
  value       = module.upcheck.secrets_parameter_prefix
}
