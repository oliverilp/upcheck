# Optional WAF: one rate-based rule that blocks a client IP sending too many requests, on every
# path: the Free plan refuses the byte match a /api/* scope-down needs ("not eligible for this
# subscription tier").
# CLOUDFRONT-scoped web ACLs live in us-east-1. A flat-rate plan requires a web ACL and
# includes its cost, so the plan turns this on.

resource "aws_wafv2_web_acl" "this" {
  count    = local.waf_enabled ? 1 : 0
  provider = aws.us_east_1

  name        = var.name
  description = "upcheck: per-IP rate limit"
  scope       = "CLOUDFRONT"

  default_action {
    allow {}
  }

  rule {
    name     = "rate-limit"
    priority = 0

    action {
      block {}
    }

    statement {
      rate_based_statement {
        limit                 = var.waf_api_rate_limit
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.name}-rate-limit"
      sampled_requests_enabled   = true
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = var.name
    sampled_requests_enabled   = true
  }

  tags = var.tags
}
