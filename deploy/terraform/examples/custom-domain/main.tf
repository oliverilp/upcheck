# The status page on your own domain, with an ACM certificate validated through Route 53.
# Optionally adds a static egress IP and a CloudFront flat-rate plan.
#
# Before applying, put an upcheck release in ./artifacts (see README.md):
#   artifacts/checker.zip, artifacts/api.zip, artifacts/web/ (web.tar.gz extracted)

module "upcheck" {
  source = "../../modules/upcheck"

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  checker_zip_path = "${path.module}/artifacts/checker.zip"
  api_zip_path     = "${path.module}/artifacts/api.zip"
  web_dist_path    = "${path.module}/artifacts/web"
  config_yaml = templatefile("${path.module}/config.yaml.tftpl", {
    site_url = "https://${var.domain_name}"
  })

  domain_name     = var.domain_name
  route53_zone_id = var.route53_zone_id

  static_egress_ip_enabled = var.static_egress_ip_enabled
  flat_rate_plan           = var.flat_rate_plan

  alarm_emails = var.alarm_emails
}
