# One table for everything: raw checks (TTL 14 days), hourly rollups (TTL 400 days), daily
# rollups, states and incidents. Every read is a Query. Provisioned capacity caps the cost:
# a burst gets throttled (and alarmed on) instead of billed.
resource "aws_dynamodb_table" "this" {
  name           = var.name
  billing_mode   = "PROVISIONED"
  read_capacity  = var.table_read_capacity
  write_capacity = var.table_write_capacity
  hash_key       = "PK"
  range_key      = "SK"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = var.point_in_time_recovery_enabled
  }

  deletion_protection_enabled = var.deletion_protection_enabled
  tags                        = var.tags
}
