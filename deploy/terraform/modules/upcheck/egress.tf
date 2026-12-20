# Optional static egress IP: the checker runs in a private subnet whose default route goes
# through a NAT instance (fck-nat, https://fck-nat.dev) with an Elastic IP. A managed NAT
# gateway would do the same for about $33/month; a t4g.nano plus the IPv4 address is about $7.
#
# The NAT uses its own ENI, so the Elastic IP and the private route stay put when the instance
# is replaced. One AZ only: if the instance fails, every check fails and the alarms fire.
# The API never goes in the VPC: it only talks to DynamoDB, so it needs no static IP.

locals {
  egress          = var.static_egress_ip_enabled
  egress_ami_id   = local.egress && var.egress_nat_ami_id == null ? data.aws_ami.fck_nat[0].id : var.egress_nat_ami_id
  egress_az       = local.egress && var.egress_availability_zone == null ? sort(data.aws_ec2_instance_type_offerings.nat[0].locations)[0] : var.egress_availability_zone
  egress_name_tag = "${var.name}-egress"
}

# Zones that offer the NAT instance type: t4g isn't available in every zone of every region.
data "aws_ec2_instance_type_offerings" "nat" {
  count = local.egress && var.egress_availability_zone == null ? 1 : 0

  location_type = "availability-zone"

  filter {
    name   = "instance-type"
    values = [var.egress_nat_instance_type]
  }
}

data "aws_ami" "fck_nat" {
  count = local.egress && var.egress_nat_ami_id == null ? 1 : 0

  most_recent = true
  owners      = ["568608671756"] # fck-nat

  filter {
    name   = "name"
    values = ["fck-nat-al2023-*-arm64-ebs"]
  }

  filter {
    name   = "architecture"
    values = ["arm64"]
  }
}

resource "aws_vpc" "egress" {
  count = local.egress ? 1 : 0

  cidr_block           = var.egress_vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = merge(var.tags, { Name = local.egress_name_tag })
}

resource "aws_internet_gateway" "egress" {
  count = local.egress ? 1 : 0

  vpc_id = aws_vpc.egress[0].id
  tags   = merge(var.tags, { Name = local.egress_name_tag })
}

resource "aws_subnet" "egress_public" {
  count = local.egress ? 1 : 0

  vpc_id            = aws_vpc.egress[0].id
  cidr_block        = cidrsubnet(var.egress_vpc_cidr, 1, 0)
  availability_zone = local.egress_az
  tags              = merge(var.tags, { Name = "${local.egress_name_tag}-public" })
}

resource "aws_subnet" "egress_private" {
  count = local.egress ? 1 : 0

  vpc_id            = aws_vpc.egress[0].id
  cidr_block        = cidrsubnet(var.egress_vpc_cidr, 1, 1)
  availability_zone = local.egress_az
  tags              = merge(var.tags, { Name = "${local.egress_name_tag}-private" })
}

resource "aws_route_table" "egress_public" {
  count = local.egress ? 1 : 0

  vpc_id = aws_vpc.egress[0].id
  tags   = merge(var.tags, { Name = "${local.egress_name_tag}-public" })
}

resource "aws_route" "egress_public_default" {
  count = local.egress ? 1 : 0

  route_table_id         = aws_route_table.egress_public[0].id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.egress[0].id
}

resource "aws_route_table_association" "egress_public" {
  count = local.egress ? 1 : 0

  subnet_id      = aws_subnet.egress_public[0].id
  route_table_id = aws_route_table.egress_public[0].id
}

resource "aws_route_table" "egress_private" {
  count = local.egress ? 1 : 0

  vpc_id = aws_vpc.egress[0].id
  tags   = merge(var.tags, { Name = "${local.egress_name_tag}-private" })
}

resource "aws_route" "egress_private_default" {
  count = local.egress ? 1 : 0

  route_table_id         = aws_route_table.egress_private[0].id
  destination_cidr_block = "0.0.0.0/0"
  network_interface_id   = aws_network_interface.nat[0].id

  # The route is a blackhole until the instance is up behind the ENI.
  depends_on = [aws_instance.nat]
}

resource "aws_route_table_association" "egress_private" {
  count = local.egress ? 1 : 0

  subnet_id      = aws_subnet.egress_private[0].id
  route_table_id = aws_route_table.egress_private[0].id
}

# Free gateway endpoints: the table writes and the status.json upload skip the NAT.
resource "aws_vpc_endpoint" "egress" {
  for_each = local.egress ? toset(["s3", "dynamodb"]) : toset([])

  vpc_id            = aws_vpc.egress[0].id
  service_name      = "com.amazonaws.${local.region}.${each.key}"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.egress_private[0].id]
  tags              = merge(var.tags, { Name = "${local.egress_name_tag}-${each.key}" })
}

# --- Security groups ---------------------------------------------------------------------------

resource "aws_security_group" "checker" {
  count = local.egress ? 1 : 0

  name        = "${var.name}-checker"
  description = "upcheck checker Lambda: outbound only"
  vpc_id      = aws_vpc.egress[0].id
  tags        = merge(var.tags, { Name = "${var.name}-checker" })
}

resource "aws_vpc_security_group_egress_rule" "checker_all" {
  count = local.egress ? 1 : 0

  security_group_id = aws_security_group.checker[0].id
  description       = "Probes, SSM and notifiers"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_security_group" "nat" {
  count = local.egress ? 1 : 0

  name        = "${var.name}-nat"
  description = "upcheck NAT instance: forwards the checker's traffic"
  vpc_id      = aws_vpc.egress[0].id
  tags        = merge(var.tags, { Name = "${var.name}-nat" })
}

resource "aws_vpc_security_group_ingress_rule" "nat_from_checker" {
  count = local.egress ? 1 : 0

  security_group_id            = aws_security_group.nat[0].id
  description                  = "Traffic from the checker"
  ip_protocol                  = "-1"
  referenced_security_group_id = aws_security_group.checker[0].id
}

resource "aws_vpc_security_group_egress_rule" "nat_all" {
  count = local.egress ? 1 : 0

  security_group_id = aws_security_group.nat[0].id
  description       = "Forwarded traffic to the internet"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# --- NAT instance ------------------------------------------------------------------------------

resource "aws_network_interface" "nat" {
  count = local.egress ? 1 : 0

  description       = "upcheck NAT"
  subnet_id         = aws_subnet.egress_public[0].id
  security_groups   = [aws_security_group.nat[0].id]
  source_dest_check = false # it forwards traffic that isn't addressed to it
  tags              = merge(var.tags, { Name = "${var.name}-nat" })
}

resource "aws_eip" "nat" {
  count = local.egress ? 1 : 0

  domain            = "vpc"
  network_interface = aws_network_interface.nat[0].id
  tags              = merge(var.tags, { Name = "${var.name}-nat" })

  depends_on = [aws_internet_gateway.egress]
}

resource "aws_instance" "nat" {
  count = local.egress ? 1 : 0

  ami           = local.egress_ami_id
  instance_type = var.egress_nat_instance_type

  primary_network_interface {
    network_interface_id = aws_network_interface.nat[0].id
  }

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required"
  }

  root_block_device {
    encrypted = true
  }

  # Burstable types default to "unlimited", which bills sustained CPU. A NAT for a few
  # requests a minute never needs it.
  dynamic "credit_specification" {
    for_each = startswith(var.egress_nat_instance_type, "t") ? [1] : []
    content {
      cpu_credits = "standard"
    }
  }

  tags = merge(var.tags, { Name = "${var.name}-nat" })

  lifecycle {
    # A new fck-nat release must not replace a working NAT. Set egress_nat_ami_id, or taint
    # the instance, to move to a newer image.
    ignore_changes = [ami]
  }
}

resource "aws_cloudwatch_metric_alarm" "nat_status" {
  count = local.egress && var.alarms_enabled ? 1 : 0

  alarm_name          = "${var.name}-nat-status"
  alarm_description   = "The upcheck NAT instance fails its status checks: every check and alert goes through it."
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed"
  dimensions          = { InstanceId = aws_instance.nat[0].id }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 3
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}
