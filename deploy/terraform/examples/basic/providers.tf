provider "aws" {
  region = var.region

  default_tags {
    tags = { Application = "upcheck" }
  }
}

# CloudFront reads certificates and web ACLs from us-east-1 only.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = { Application = "upcheck" }
  }
}
