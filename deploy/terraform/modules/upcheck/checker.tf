# The checker: one run per schedule tick probes every endpoint, writes the table, publishes
# status.json to the site bucket and sends alerts.

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "checker" {
  name                 = local.checker_function_name
  assume_role_policy   = data.aws_iam_policy_document.lambda_assume.json
  permissions_boundary = var.permissions_boundary_arn
  tags                 = var.tags
}

data "aws_iam_policy_document" "checker" {
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.checker.arn}:*"]
  }

  # Transactions (state change + incident) are authorised per item: Put, Update, Delete.
  statement {
    sid       = "Table"
    actions   = ["dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]
    resources = [aws_dynamodb_table.this.arn]
  }

  statement {
    sid       = "PublishStatus"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.web.arn}/${local.status_key}"]
  }

  statement {
    sid       = "ReadConfig"
    actions   = ["ssm:GetParameter"]
    resources = ["${local.ssm_arn_prefix}/${trimprefix(local.config_parameter_name, "/")}"]
  }

  # Only the parameters the enabled notifiers need are read, but which those are is decided
  # by config.yaml at runtime.
  statement {
    sid       = "ReadSecrets"
    actions   = ["ssm:GetParameters"]
    resources = ["${local.ssm_arn_prefix}/${trimprefix(local.secrets_prefix, "/")}*"]
  }

  dynamic "statement" {
    for_each = var.secrets_kms_key_arn != null ? [var.secrets_kms_key_arn] : []
    content {
      sid       = "DecryptSecrets"
      actions   = ["kms:Decrypt"]
      resources = [statement.value]
    }
  }
}

resource "aws_iam_role_policy" "checker" {
  name   = "checker"
  role   = aws_iam_role.checker.id
  policy = data.aws_iam_policy_document.checker.json
}

resource "aws_iam_role_policy_attachment" "checker_vpc" {
  count = var.static_egress_ip_enabled ? 1 : 0

  role       = aws_iam_role.checker.name
  policy_arn = "arn:${local.partition}:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}

resource "aws_cloudwatch_log_group" "checker" {
  name              = "/aws/lambda/${local.checker_function_name}"
  retention_in_days = var.log_retention_days
  tags              = var.tags
}

resource "aws_lambda_function" "checker" {
  function_name = local.checker_function_name
  description   = "upcheck checker: probes the endpoints, stores results, publishes status.json, alerts"
  role          = aws_iam_role.checker.arn
  runtime       = "nodejs24.x"
  handler       = "index.handler"
  architectures = ["arm64"]
  memory_size   = var.checker_memory_mb
  timeout       = local.checker_timeout
  # 1: a slow run can never overlap the next one. -1 means unreserved.
  reserved_concurrent_executions = coalesce(var.checker_reserved_concurrency, -1)

  filename         = local.lambda_from_s3 ? null : var.checker_zip_path
  source_code_hash = local.lambda_from_s3 ? null : filebase64sha256(var.checker_zip_path)
  s3_bucket        = local.lambda_from_s3 ? var.lambda_s3_bucket : null
  s3_key           = local.lambda_from_s3 ? var.checker_s3_key : null

  environment {
    variables = {
      UPCHECK_TABLE            = aws_dynamodb_table.this.name
      UPCHECK_BUCKET           = aws_s3_bucket.web.id
      UPCHECK_STATUS_KEY       = local.status_key
      UPCHECK_CONFIG_PARAMETER = local.config_parameter_name
      UPCHECK_SSM_PREFIX       = local.secrets_prefix
    }
  }

  logging_config {
    log_format = "Text" # Powertools Logger already writes one JSON object per line
    log_group  = aws_cloudwatch_log_group.checker.name
  }

  dynamic "vpc_config" {
    for_each = var.static_egress_ip_enabled ? [1] : []
    content {
      subnet_ids         = [aws_subnet.egress_private[0].id]
      security_group_ids = [aws_security_group.checker[0].id]
    }
  }

  tags = var.tags

  lifecycle {
    precondition {
      condition     = local.artifact_mode_ok
      error_message = "Set checker_zip_path and api_zip_path, or lambda_s3_bucket with checker_s3_key and api_s3_key (not both)."
    }
    precondition {
      condition     = local.config_source_ok
      error_message = "Set exactly one of config_yaml and config_parameter_name."
    }
  }

  depends_on = [
    aws_iam_role_policy.checker,
    aws_iam_role_policy_attachment.checker_vpc,
    aws_route.egress_private_default,
  ]
}

# A failed run is never retried: retrying would count the same minute twice. Throttled
# events (a run still going when the next tick fires) expire after a minute.
resource "aws_lambda_function_event_invoke_config" "checker" {
  function_name                = aws_lambda_function.checker.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = 60
}

# --- Schedule ----------------------------------------------------------------------------------

data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name                 = "${var.name}-scheduler"
  assume_role_policy   = data.aws_iam_policy_document.scheduler_assume.json
  permissions_boundary = var.permissions_boundary_arn
  tags                 = var.tags
}

data "aws_iam_policy_document" "scheduler" {
  statement {
    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.checker.arn]
  }
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "invoke-checker"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler.json
}

resource "aws_scheduler_schedule" "checker" {
  name        = local.checker_function_name
  description = "Runs the upcheck checker"
  schedule_expression = (
    var.check_interval_minutes == 1 ? "rate(1 minute)" : "rate(${var.check_interval_minutes} minutes)"
  )

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.checker.arn
    role_arn = aws_iam_role.scheduler.arn

    retry_policy {
      maximum_retry_attempts       = 0
      maximum_event_age_in_seconds = 60
    }
  }

  depends_on = [aws_iam_role_policy.scheduler]
}
