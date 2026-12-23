# Offline tests: mocked providers, no AWS account or credentials. They check the module's own
# logic (conditionals, preconditions, names, upload rules), not AWS behaviour.
# Run with: terraform init && terraform test

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }
  mock_data "aws_region" {
    defaults = { region = "eu-north-1" }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{}" }
  }
  mock_data "aws_ec2_instance_type_offerings" {
    defaults = { locations = ["eu-north-1b", "eu-north-1a"] }
  }
  mock_data "aws_ami" {
    defaults = { id = "ami-0123456789abcdef0" }
  }
  mock_resource "aws_lambda_function_url" {
    defaults = { function_url = "https://abc123.lambda-url.eu-north-1.on.aws/" }
  }
  mock_resource "aws_cloudfront_distribution" {
    defaults = {
      arn            = "arn:aws:cloudfront::123456789012:distribution/E2EXAMPLE"
      domain_name    = "d111111abcdef8.cloudfront.net"
      hosted_zone_id = "Z2FDTNDATAQYW2"
    }
  }
  mock_resource "aws_eip" {
    defaults = { public_ip = "198.51.100.7" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/upcheck-mock" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:eu-north-1:123456789012:upcheck-alarms" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::upcheck-web-mock" }
  }
  mock_resource "aws_dynamodb_table" {
    defaults = { arn = "arn:aws:dynamodb:eu-north-1:123456789012:table/upcheck" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:eu-north-1:123456789012:log-group:/aws/lambda/upcheck-mock" }
  }
  mock_resource "aws_lambda_function" {
    defaults = { arn = "arn:aws:lambda:eu-north-1:123456789012:function:upcheck-mock" }
  }
  mock_resource "aws_cloudfront_function" {
    defaults = { arn = "arn:aws:cloudfront::123456789012:function/upcheck-mock" }
  }
}

mock_provider "aws" {
  alias = "us_east_1"

  mock_resource "aws_acm_certificate" {
    defaults = {
      arn = "arn:aws:acm:us-east-1:123456789012:certificate/00000000-0000-0000-0000-000000000000"
      domain_validation_options = [{
        domain_name           = "status.example.com"
        resource_record_name  = "_0123.status.example.com."
        resource_record_type  = "CNAME"
        resource_record_value = "_4567.acm-validations.aws."
      }]
    }
  }
  mock_resource "aws_acm_certificate_validation" {
    defaults = { certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/00000000-0000-0000-0000-000000000000" }
  }
  mock_resource "aws_wafv2_web_acl" {
    defaults = { arn = "arn:aws:wafv2:us-east-1:123456789012:global/webacl/upcheck/00000000-0000-0000-0000-000000000000" }
  }
}

variables {
  checker_zip_path = "./tests/fixtures/lambda.zip"
  api_zip_path     = "./tests/fixtures/lambda.zip"
  web_dist_path    = "./tests/fixtures/web"
  config_yaml      = "endpoints: []\n"
}

run "defaults" {
  assert {
    condition     = aws_ssm_parameter.config[0].name == "/upcheck/config"
    error_message = "config_yaml should create /<name>/config"
  }
  assert {
    condition     = aws_lambda_function.checker.environment[0].variables.UPCHECK_CONFIG_PARAMETER == "/upcheck/config"
    error_message = "the checker should read the created parameter"
  }
  assert {
    condition     = aws_lambda_function.checker.environment[0].variables.UPCHECK_SSM_PREFIX == "/upcheck/"
    error_message = "the secrets prefix should default to /<name>/"
  }
  assert {
    condition     = aws_lambda_function.checker.reserved_concurrent_executions == 1 && aws_lambda_function.api.reserved_concurrent_executions == 3
    error_message = "reserved concurrency guardrails should be on by default"
  }
  assert {
    condition     = length(aws_lambda_function.checker.vpc_config) == 0 && length(aws_vpc.egress) == 0 && output.egress_ip == null
    error_message = "no VPC without static_egress_ip_enabled"
  }
  assert {
    condition     = aws_iam_role.api.permissions_boundary == null && aws_iam_role.checker.permissions_boundary == null && aws_iam_role.scheduler.permissions_boundary == null
    error_message = "no permissions boundary by default"
  }
  assert {
    condition     = aws_scheduler_schedule.checker.schedule_expression == "rate(1 minute)"
    error_message = "one run a minute by default"
  }
  assert {
    condition     = length(aws_wafv2_web_acl.this) == 0 && length(aws_pricingplanmanager_subscription.this) == 0
    error_message = "WAF and the flat-rate plan should be off by default"
  }
  assert {
    condition     = length(aws_acm_certificate.this) == 0 && aws_cloudfront_distribution.this.viewer_certificate[0].cloudfront_default_certificate
    error_message = "no certificate without domain_name"
  }
  assert {
    condition     = output.url == "https://d111111abcdef8.cloudfront.net"
    error_message = "url should be the cloudfront.net domain"
  }
  assert {
    condition = alltrue([for fn in [aws_lambda_function.checker, aws_lambda_function.api] :
    fn.runtime == "nodejs24.x" && fn.handler == "index.handler" && one(fn.architectures) == "arm64"])
    error_message = "both functions should run the Node bundles (nodejs24.x, index.handler, arm64)"
  }
  assert {
    condition     = aws_lambda_function_url.api.invoke_mode == "BUFFERED" && aws_lambda_function.checker.timeout == 60
    error_message = "the API should use a BUFFERED function URL and the checker a 60 s timeout"
  }
  assert {
    condition     = toset(keys(aws_lambda_function.api.environment[0].variables)) == toset(["UPCHECK_TABLE"])
    error_message = "the API should get the table name and nothing else"
  }
  assert {
    condition     = toset(keys(aws_s3_object.web)) == toset(["index.html", "favicon.svg", "assets/index-abc123.js"])
    error_message = "every web file except status.json should be uploaded"
  }
  assert {
    condition     = aws_s3_object.web["index.html"].cache_control == "no-cache" && aws_s3_object.web["index.html"].content_type == "text/html; charset=utf-8"
    error_message = "index.html should be revalidated"
  }
  assert {
    condition     = aws_s3_object.web["assets/index-abc123.js"].cache_control == "public, max-age=31536000, immutable"
    error_message = "fingerprinted assets should be cached for a year"
  }
  assert {
    condition     = aws_s3_object.web["favicon.svg"].content_type == "image/svg+xml"
    error_message = "content types should follow the extension"
  }
  assert {
    condition     = length(aws_cloudwatch_metric_alarm.checker_stopped) == 1 && length(aws_cloudwatch_metric_alarm.nat_status) == 0
    error_message = "alarms on by default, the NAT alarm only with the NAT"
  }
}

run "custom_domain_flat_rate_and_static_ip" {
  variables {
    name                     = "status"
    domain_name              = "status.example.com"
    route53_zone_id          = "Z0123456789EXAMPLE"
    flat_rate_plan           = "PRO"
    static_egress_ip_enabled = true
    check_interval_minutes   = 5
  }

  assert {
    condition     = contains(aws_cloudfront_distribution.this.aliases, "status.example.com") && output.url == "https://status.example.com"
    error_message = "the domain should be an alias and the url"
  }
  assert {
    condition     = aws_cloudfront_distribution.this.viewer_certificate[0].ssl_support_method == "sni-only" && length(aws_route53_record.alias) == 2
    error_message = "custom domain needs an SNI certificate and A/AAAA aliases"
  }
  assert {
    condition     = aws_route53_record.validation[0].type == "CNAME" && aws_route53_record.validation[0].records == toset(["_4567.acm-validations.aws."])
    error_message = "the certificate should be validated through Route 53"
  }
  assert {
    condition     = length(aws_wafv2_web_acl.this) == 1 && aws_cloudfront_distribution.this.web_acl_id == aws_wafv2_web_acl.this[0].arn
    error_message = "a flat-rate plan should turn WAF on"
  }
  # The mocks accept any text, AWS doesn't: patterns from CreateWebACL and CreateSecurityGroup.
  assert {
    condition     = can(regex("^[\\w+=:#@/\\-,.][\\w+=:#@/\\-,.\\s]+[\\w+=:#@/\\-,.]$", aws_wafv2_web_acl.this[0].description))
    error_message = "WAF rejects the web ACL description (no * or quotes)"
  }
  assert {
    condition = alltrue([for description in [
      aws_security_group.checker[0].description,
      aws_security_group.nat[0].description,
      aws_vpc_security_group_egress_rule.checker_all[0].description,
      aws_vpc_security_group_egress_rule.nat_all[0].description,
      aws_vpc_security_group_ingress_rule.nat_from_checker[0].description,
    ] : can(regex("^[a-zA-Z0-9 ._:/()#,@\\[\\]+=&;{}!$*-]{1,255}$", description))])
    error_message = "EC2 rejects a security group description (no quotes)"
  }
  assert {
    condition     = aws_pricingplanmanager_subscription.this[0].plan_tier == "PRO" && aws_pricingplanmanager_subscription.this[0].approval_mode == "MANUAL"
    error_message = "the plan subscription should default to manual approval"
  }
  assert {
    condition     = aws_subnet.egress_private[0].availability_zone == "eu-north-1a" && aws_subnet.egress_private[0].cidr_block == "10.42.0.128/25"
    error_message = "the private subnet should be the upper half, in the first zone offering the NAT type"
  }
  assert {
    condition     = aws_lambda_function.checker.vpc_config[0].subnet_ids == toset([aws_subnet.egress_private[0].id])
    error_message = "the checker should run in the private subnet"
  }
  assert {
    condition     = aws_network_interface.nat[0].source_dest_check == false && aws_route.egress_private_default[0].network_interface_id == aws_network_interface.nat[0].id
    error_message = "the private default route should go through the NAT's ENI"
  }
  assert {
    condition     = aws_instance.nat[0].ami == "ami-0123456789abcdef0" && aws_instance.nat[0].credit_specification[0].cpu_credits == "standard"
    error_message = "the NAT should use the fck-nat image with standard CPU credits"
  }
  assert {
    condition     = toset(keys(aws_vpc_endpoint.egress)) == toset(["s3", "dynamodb"])
    error_message = "S3 and DynamoDB should use gateway endpoints"
  }
  assert {
    condition     = output.egress_ip == "198.51.100.7" && length(aws_cloudwatch_metric_alarm.nat_status) == 1
    error_message = "the egress IP should be an output, and the NAT alarmed"
  }
  assert {
    condition     = aws_scheduler_schedule.checker.schedule_expression == "rate(5 minutes)"
    error_message = "check_interval_minutes should set the rate"
  }
  assert {
    condition     = aws_ssm_parameter.config[0].name == "/status/config" && aws_lambda_function.checker.function_name == "status-checker"
    error_message = "name should prefix the resources"
  }
}

run "free_plan_is_eligible_and_starts_at_once" {
  variables {
    flat_rate_plan = "FREE"
  }

  assert {
    condition     = aws_pricingplanmanager_subscription.this[0].approval_mode == "IMMEDIATE"
    error_message = "AWS rejects MANUAL approval for the FREE plan"
  }
  # The mocks accept both, AWS answers "not eligible for this subscription tier".
  assert {
    condition     = aws_cloudfront_distribution.this.price_class == "PriceClass_All"
    error_message = "the FREE plan refuses a smaller price class"
  }
  assert {
    condition     = alltrue([for rule in aws_wafv2_web_acl.this[0].rule : length(rule.statement[0].rate_based_statement[0].scope_down_statement) == 0])
    error_message = "the FREE plan refuses byte match, so the rate limit can't be scoped to a path"
  }
}

run "permissions_boundary_on_every_role" {
  variables {
    permissions_boundary_arn = "arn:aws:iam::123456789012:policy/upcheck-boundary"
  }

  assert {
    condition = alltrue([
      for role in [aws_iam_role.api, aws_iam_role.checker, aws_iam_role.scheduler] :
      role.permissions_boundary == "arn:aws:iam::123456789012:policy/upcheck-boundary"
    ])
    error_message = "permissions_boundary_arn should reach all three roles"
  }
}

run "s3_artifacts_and_external_config" {
  variables {
    checker_zip_path             = null
    api_zip_path                 = null
    web_dist_path                = null
    lambda_s3_bucket             = "my-artifacts"
    checker_s3_key               = "v1.0.0/checker.zip"
    api_s3_key                   = "v1.0.0/api.zip"
    config_yaml                  = null
    config_parameter_name        = "/shared/upcheck-config"
    secrets_parameter_prefix     = "/shared/upcheck/"
    checker_reserved_concurrency = null
    api_reserved_concurrency     = null
    alarms_enabled               = false
  }

  assert {
    condition     = aws_lambda_function.checker.s3_key == "v1.0.0/checker.zip" && aws_lambda_function.checker.filename == null
    error_message = "S3 artifacts should replace the zip paths"
  }
  assert {
    condition     = length(aws_ssm_parameter.config) == 0 && aws_lambda_function.checker.environment[0].variables.UPCHECK_CONFIG_PARAMETER == "/shared/upcheck-config"
    error_message = "an external parameter should be used as is"
  }
  assert {
    condition     = aws_lambda_function.checker.environment[0].variables.UPCHECK_SSM_PREFIX == "/shared/upcheck/"
    error_message = "secrets_parameter_prefix should reach the checker"
  }
  assert {
    condition     = aws_lambda_function.checker.reserved_concurrent_executions == -1 && aws_lambda_function.api.reserved_concurrent_executions == -1
    error_message = "null reserved concurrency should leave the functions unreserved"
  }
  assert {
    condition     = length(aws_s3_object.web) == 0
    error_message = "web_dist_path = null should skip the upload"
  }
  assert {
    condition     = length(aws_sns_topic.alarms) == 0 && length(aws_cloudwatch_metric_alarm.checker_errors) == 0 && output.alarm_topic_arn == null
    error_message = "alarms_enabled = false should create no alarms"
  }
}

run "rejects_both_artifact_modes" {
  command = plan

  variables {
    lambda_s3_bucket = "my-artifacts"
    checker_s3_key   = "v1.0.0/checker.zip"
    api_s3_key       = "v1.0.0/api.zip"
  }

  expect_failures = [aws_lambda_function.checker, aws_lambda_function.api]
}

run "rejects_two_config_sources" {
  command = plan

  variables {
    config_parameter_name = "/shared/upcheck-config"
  }

  expect_failures = [aws_lambda_function.checker]
}

run "rejects_domain_without_zone" {
  command = plan

  variables {
    domain_name = "status.example.com"
  }

  expect_failures = [aws_cloudfront_distribution.this]
}

run "rejects_bad_inputs" {
  command = plan

  variables {
    name                   = "Upcheck"
    flat_rate_plan         = "ENTERPRISE"
    egress_vpc_cidr        = "10.42.0.0/28"
    check_interval_minutes = 10
    log_retention_days     = 10
  }

  expect_failures = [
    var.name,
    var.flat_rate_plan,
    var.egress_vpc_cidr,
    var.check_interval_minutes,
    var.log_retention_days,
  ]
}
