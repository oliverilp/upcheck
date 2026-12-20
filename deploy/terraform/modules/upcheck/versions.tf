terraform {
  # 1.6 is the oldest release shared by Terraform and OpenTofu that this module supports.
  required_version = ">= 1.6.0"

  required_providers {
    aws = {
      source = "hashicorp/aws"
      # 6.69 adds aws_pricingplanmanager_subscription (CloudFront flat-rate plans); 6.28 adds
      # invoked_via_function_url on aws_lambda_permission.
      version = ">= 6.69, < 7.0"
      # CloudFront only accepts ACM certificates and WAF web ACLs from us-east-1, and the
      # flat-rate plan subscription is managed there too.
      configuration_aliases = [aws.us_east_1]
    }
  }
}
