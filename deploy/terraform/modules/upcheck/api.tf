# The read-only API behind /api/*: a function URL that only CloudFront can call (AWS_IAM auth,
# signed by origin access control). It reads the table and nothing else.

resource "aws_iam_role" "api" {
  name                 = local.api_function_name
  assume_role_policy   = data.aws_iam_policy_document.lambda_assume.json
  permissions_boundary = var.permissions_boundary_arn
  tags                 = var.tags
}

data "aws_iam_policy_document" "api" {
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.api.arn}:*"]
  }

  statement {
    sid       = "Table"
    actions   = ["dynamodb:Query"]
    resources = [aws_dynamodb_table.this.arn]
  }
}

resource "aws_iam_role_policy" "api" {
  name   = "api"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api.json
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${local.api_function_name}"
  retention_in_days = var.log_retention_days
  tags              = var.tags
}

# Never in the VPC: it needs no egress, and a VPC would only add cold-start and NAT costs.
resource "aws_lambda_function" "api" {
  function_name = local.api_function_name
  description   = "upcheck read-only API (/api/history, /api/daily, /api/incidents)"
  role          = aws_iam_role.api.arn
  runtime       = "nodejs24.x"
  handler       = "index.handler"
  architectures = ["arm64"]
  memory_size   = var.api_memory_mb
  timeout       = 10
  # A hard cap on cost if the cache is bypassed: excess requests get 429s, not invoices.
  reserved_concurrent_executions = coalesce(var.api_reserved_concurrency, -1)

  filename         = local.lambda_from_s3 ? null : var.api_zip_path
  source_code_hash = local.lambda_from_s3 ? null : filebase64sha256(var.api_zip_path)
  s3_bucket        = local.lambda_from_s3 ? var.lambda_s3_bucket : null
  s3_key           = local.lambda_from_s3 ? var.api_s3_key : null

  environment {
    variables = {
      UPCHECK_TABLE = aws_dynamodb_table.this.name
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.api.name
  }

  tags = var.tags

  lifecycle {
    precondition {
      condition     = local.artifact_mode_ok
      error_message = "Set checker_zip_path and api_zip_path, or lambda_s3_bucket with checker_s3_key and api_s3_key (not both)."
    }
  }

  depends_on = [aws_iam_role_policy.api]
}

resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "AWS_IAM"
  invoke_mode        = "BUFFERED" # responses are small JSON; streaming would bring nothing
}

# Function URLs created since October 2025 need both permissions. The second is limited to
# calls through the function URL, so CloudFront can't invoke the function directly.
resource "aws_lambda_permission" "cloudfront_function_url" {
  statement_id           = "AllowCloudFrontInvokeFunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.api.function_name
  function_url_auth_type = "AWS_IAM"
  principal              = "cloudfront.amazonaws.com"
  source_arn             = aws_cloudfront_distribution.this.arn
}

resource "aws_lambda_permission" "cloudfront_invoke" {
  statement_id             = "AllowCloudFrontInvokeFunction"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.api.function_name
  invoked_via_function_url = true
  principal                = "cloudfront.amazonaws.com"
  source_arn               = aws_cloudfront_distribution.this.arn
}
