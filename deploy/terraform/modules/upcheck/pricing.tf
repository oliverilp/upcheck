# Optional CloudFront flat-rate pricing plan. The plan covers CloudFront, WAF and DDoS
# protection for a fixed monthly price with no overage charges. The distribution uses only
# managed policies and two cache behaviours, so it stays within the Free and Pro limits.
# Eligibility rules (account type, unsupported features):
# https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html

resource "aws_pricingplanmanager_subscription" "this" {
  count    = var.flat_rate_plan != null ? 1 : 0
  provider = aws.us_east_1

  plan_family   = "CloudFront"
  plan_tier     = var.flat_rate_plan
  approval_mode = var.flat_rate_plan == "FREE" ? "IMMEDIATE" : var.flat_rate_plan_approval_mode # AWS rejects MANUAL for FREE
  resource_arns = [aws_cloudfront_distribution.this.arn, aws_wafv2_web_acl.this[0].arn]
}
