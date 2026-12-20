# config.yaml lives in Parameter Store, read by the checker on every run, so editing it needs
# neither a rebuild nor a redeploy. It is never in the site bucket, so CloudFront can't serve it.
resource "aws_ssm_parameter" "config" {
  count = var.config_yaml != null ? 1 : 0

  name        = "/${var.name}/config"
  description = "upcheck config.yaml: endpoints, alerting and site branding. Read by ${local.checker_function_name} on every run."
  type        = "String"
  # Standard (free, 4 KB) unless the document is larger; then Advanced (8 KB, $0.05/month).
  tier  = "Intelligent-Tiering"
  value = var.config_yaml
  tags  = var.tags
}
