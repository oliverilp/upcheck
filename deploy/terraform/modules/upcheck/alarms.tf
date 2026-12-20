# Alarms on what can silently break a status page: the checker not running or failing, and
# the guardrails (reserved concurrency, provisioned capacity) starting to bite.

resource "aws_sns_topic" "alarms" {
  count = var.alarms_enabled ? 1 : 0

  name = "${var.name}-alarms"
  tags = var.tags
}

resource "aws_sns_topic_subscription" "email" {
  for_each = var.alarms_enabled ? toset(var.alarm_emails) : toset([])

  topic_arn = aws_sns_topic.alarms[0].arn
  protocol  = "email"
  endpoint  = each.value
}

locals {
  alarm_actions = var.alarms_enabled ? [aws_sns_topic.alarms[0].arn] : []
}

# No invocations for 5 minutes: the schedule, its role or the function is broken. Missing
# data means nothing ran, so it counts as breaching.
resource "aws_cloudwatch_metric_alarm" "checker_stopped" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${var.name}-checker-stopped"
  alarm_description   = "The upcheck checker hasn't run for 5 minutes: the status page is frozen."
  namespace           = "AWS/Lambda"
  metric_name         = "Invocations"
  dimensions          = { FunctionName = aws_lambda_function.checker.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}

# A run fails when any endpoint couldn't be stored, status.json couldn't be published, an
# alert couldn't be sent or the config couldn't be reloaded. 3 failing minutes out of 5 rides
# out a one-off blip.
resource "aws_cloudwatch_metric_alarm" "checker_errors" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${var.name}-checker-errors"
  alarm_description   = "upcheck checker runs are failing: see its log group for the error."
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.checker.function_name }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}

# The API's reserved concurrency is being hit: visitors get errors. Usually someone is
# bypassing the cache; consider WAF or a flat-rate plan.
resource "aws_cloudwatch_metric_alarm" "api_throttles" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${var.name}-api-throttles"
  alarm_description   = "The upcheck API is throttled by its reserved concurrency."
  namespace           = "AWS/Lambda"
  metric_name         = "Throttles"
  dimensions          = { FunctionName = aws_lambda_function.api.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}

# The table's provisioned capacity is exhausted. The SDK retries, so a few throttles are
# harmless; persistent ones mean too many endpoints or traffic past the cache.
resource "aws_cloudwatch_metric_alarm" "table_throttles" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${var.name}-table-throttles"
  alarm_description   = "The upcheck DynamoDB table is throttling reads or writes."
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags

  metric_query {
    id          = "throttles"
    expression  = "FILL(reads, 0) + FILL(writes, 0)"
    label       = "Read and write throttle events"
    return_data = true
  }

  metric_query {
    id = "reads"
    metric {
      namespace   = "AWS/DynamoDB"
      metric_name = "ReadThrottleEvents"
      dimensions  = { TableName = aws_dynamodb_table.this.name }
      stat        = "Sum"
      period      = 300
    }
  }

  metric_query {
    id = "writes"
    metric {
      namespace   = "AWS/DynamoDB"
      metric_name = "WriteThrottleEvents"
      dimensions  = { TableName = aws_dynamodb_table.this.name }
      stat        = "Sum"
      period      = 300
    }
  }
}
