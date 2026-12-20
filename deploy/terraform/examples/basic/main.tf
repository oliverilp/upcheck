# The smallest deployment: the status page on its *.cloudfront.net domain.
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
  config_yaml      = file("${path.module}/config.yaml")

  alarm_emails = var.alarm_emails
}
