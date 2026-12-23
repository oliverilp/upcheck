# upcheck Terraform module

Deploys upcheck from its release artifacts into one AWS account and region. Works with
Terraform 1.6+ and OpenTofu 1.6+.

```mermaid
flowchart LR
  viewer([Visitor]) --> cf[CloudFront<br/>+ optional WAF]
  cf -- "/*  (OAC)" --> s3[(S3: web app,<br/>status.json)]
  cf -- "/api/*  (OAC)" --> api[API Lambda<br/>function URL]
  api -- Query --> ddb[(DynamoDB)]
  sched[EventBridge Scheduler<br/>every minute] --> checker[Checker Lambda]
  checker -- GetParameter --> ssm[(SSM: config.yaml,<br/>secrets)]
  checker --> ddb
  checker -- PutObject status.json --> s3
  checker -. "probes (optional static IP via NAT)" .-> targets([Your endpoints])
  checker -.-> notify([Telegram / Discord])
  cw[CloudWatch alarms] --> sns[SNS]
```

## What it creates

| Part | Resources | Notes |
|------|-----------|-------|
| Site | private S3 bucket, CloudFront distribution, two origin access controls, two CloudFront Functions | Managed cache, origin-request and security-header policies only, so the distribution stays eligible for the Free and Pro flat-rate plans. |
| API | Lambda (Node.js, arm64), IAM function URL | Reachable only through CloudFront. `dynamodb:Query` on the table is its only data permission. |
| Checker | Lambda (Node.js, arm64), EventBridge Scheduler schedule | Reads `config.yaml` from SSM on every run. Retries are off: a retry would count the same minute twice. |
| Data | DynamoDB table, provisioned 5/5 by default | Point-in-time recovery and deletion protection on by default. |
| Config | SSM `String` parameter `/<name>/config` | Or pass `config_parameter_name` to manage it yourself. |
| Alarms | SNS topic, CloudWatch alarms | Checker stopped, checker errors, API throttles, DynamoDB throttles, NAT status. |
| Optional | ACM certificate + Route 53 records, WAF web ACL, flat-rate plan, VPC + NAT instance + Elastic IP | See the variables below. |

## Usage

```hcl
provider "aws" {
  region = "eu-north-1"
}

provider "aws" {
  alias  = "us_east_1" # CloudFront certificates and web ACLs live there
  region = "us-east-1"
}

module "upcheck" {
  source = "github.com/oliverilp/upcheck//deploy/terraform/modules/upcheck?ref=v1.0.0"

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  checker_zip_path = "${path.module}/artifacts/checker.zip"
  api_zip_path     = "${path.module}/artifacts/api.zip"
  web_dist_path    = "${path.module}/artifacts/web"
  config_yaml      = file("${path.module}/config.yaml")

  alarm_emails = ["ops@example.com"]
}
```

Use the same `ref` as the release the artifacts come from: the module and the binaries are
versioned together. Complete examples: [`examples/basic`](../../examples/basic) and
[`examples/custom-domain`](../../examples/custom-domain).

### Artifacts

Each release has `checker.zip`, `api.zip`, `web.tar.gz` and `SHA256SUMS`. Pass the zips as
local paths (`*_zip_path`), or upload them to a bucket in the same region and pass
`lambda_s3_bucket` with `checker_s3_key` and `api_s3_key`. Extract `web.tar.gz` and pass the
directory as `web_dist_path`; the module uploads every file except `status.json`, which
belongs to the checker.

### Configuration and secrets

`config_yaml` is the whole `config.yaml`: endpoints, alerting and branding. It holds no
secrets, but endpoint URLs end up in Terraform state. The checker rereads it every run, so
`terraform apply` with a new `config_yaml` takes effect within a minute.

Notifier secrets never pass through Terraform. Create them as SecureString parameters under
`secrets_parameter_prefix` (default `/<name>/`):

```bash
aws ssm put-parameter --type SecureString --name /upcheck/telegram-bot-token --value '...'
aws ssm put-parameter --type SecureString --name /upcheck/telegram-chat-id --value '...'
aws ssm put-parameter --type SecureString --name /upcheck/discord-webhook-url --value '...'
```

Only the ones for the notifiers listed in `alerting.notifiers` are read.

### Cost guardrails

- **Reserved concurrency.** The checker is capped at 1, so runs never overlap. The API is
  capped at 3, which bounds its cost even if the cache is bypassed. New accounts often
  have a concurrency quota of 10, and Lambda keeps 10 unreserved, so reserving anything
  fails. Set `checker_reserved_concurrency` and `api_reserved_concurrency` to `null` until
  the quota is raised.
- **Query allowlist.** A CloudFront Function drops every query parameter the API doesn't
  use, plus cookies and method-override headers. API answers aren't cached: every request
  runs the Lambda, up to its concurrency limit.
- **Provisioned DynamoDB.** A fixed capacity caps the bill. Throttling raises an alarm
  instead of a surprise charge.
- **WAF.** `waf_enabled` adds a per-IP rate limit. Outside a flat-rate plan it
  costs about $6/month plus $0.60 per million requests (about $7.30/month per protected
  distribution from February 2027).
- **Flat-rate plan.** `flat_rate_plan = "FREE"` (or `PRO`, ...) puts CloudFront, WAF and
  DDoS protection under a fixed monthly price with no overage charges. It requires a web
  ACL, so it turns WAF on. Check eligibility first: [flat-rate pricing plans][flat-rate].
  `flat_rate_plan_approval_mode` defaults to `MANUAL`, so a paid tier waits for your
  approval in the console. `FREE` always starts at once.

[flat-rate]: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html

### Static egress IP

`static_egress_ip_enabled = true` runs the checker in a private subnet behind a
[fck-nat](https://fck-nat.dev) instance with an Elastic IP (output `egress_ip`), so firewalls
can allowlist one address. It costs about $7/month (t4g.nano + public IPv4) instead of the
roughly $33 of a NAT gateway. It runs in one AZ: if the instance fails, every check fails,
alerts can't be sent, and the checker-errors and NAT-status alarms fire. The API never runs
in the VPC: it only talks to DynamoDB, so it needs no static IP.

### Destroying

- Set `deletion_protection_enabled = false` and apply before `terraform destroy`.
- The site bucket holds `status.json`, so set `web_bucket_force_destroy = true` first too.
- A distribution on a flat-rate plan can't be deleted until the plan's billing cycle ends.
- Lambda's VPC network interfaces take up to about 20 minutes to release, so destroying with
  a static egress IP is slow.

<!-- BEGIN_TF_DOCS -->
### Requirements

| Name | Version |
| ---- | ------- |
| terraform | >= 1.6.0 |
| aws | >= 6.69, < 7.0 |

### Providers

| Name | Version |
| ---- | ------- |
| aws | >= 6.69, < 7.0 |
| aws.us\_east\_1 | >= 6.69, < 7.0 |

### Resources

| Name | Type |
| ---- | ---- |
| [aws_acm_certificate.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/acm_certificate) | resource |
| [aws_acm_certificate_validation.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/acm_certificate_validation) | resource |
| [aws_cloudfront_distribution.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_distribution) | resource |
| [aws_cloudfront_function.api_request](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_function) | resource |
| [aws_cloudfront_function.spa_rewrite](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_function) | resource |
| [aws_cloudfront_origin_access_control.api](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_origin_access_control) | resource |
| [aws_cloudfront_origin_access_control.web](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_origin_access_control) | resource |
| [aws_cloudwatch_log_group.api](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_group) | resource |
| [aws_cloudwatch_log_group.checker](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_group) | resource |
| [aws_cloudwatch_metric_alarm.api_throttles](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_cloudwatch_metric_alarm.checker_errors](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_cloudwatch_metric_alarm.checker_stopped](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_cloudwatch_metric_alarm.nat_status](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_cloudwatch_metric_alarm.table_throttles](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_dynamodb_table.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/dynamodb_table) | resource |
| [aws_eip.nat](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/eip) | resource |
| [aws_iam_role.api](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role) | resource |
| [aws_iam_role.checker](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role) | resource |
| [aws_iam_role.scheduler](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role) | resource |
| [aws_iam_role_policy.api](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role_policy) | resource |
| [aws_iam_role_policy.checker](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role_policy) | resource |
| [aws_iam_role_policy.scheduler](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role_policy) | resource |
| [aws_iam_role_policy_attachment.checker_vpc](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role_policy_attachment) | resource |
| [aws_instance.nat](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/instance) | resource |
| [aws_internet_gateway.egress](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/internet_gateway) | resource |
| [aws_lambda_function.api](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function) | resource |
| [aws_lambda_function.checker](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function) | resource |
| [aws_lambda_function_event_invoke_config.checker](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function_event_invoke_config) | resource |
| [aws_lambda_function_url.api](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function_url) | resource |
| [aws_lambda_permission.cloudfront_function_url](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_lambda_permission.cloudfront_invoke](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_network_interface.nat](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/network_interface) | resource |
| [aws_pricingplanmanager_subscription.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/pricingplanmanager_subscription) | resource |
| [aws_route.egress_private_default](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/route) | resource |
| [aws_route.egress_public_default](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/route) | resource |
| [aws_route53_record.alias](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/route53_record) | resource |
| [aws_route53_record.validation](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/route53_record) | resource |
| [aws_route_table.egress_private](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/route_table) | resource |
| [aws_route_table.egress_public](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/route_table) | resource |
| [aws_route_table_association.egress_private](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/route_table_association) | resource |
| [aws_route_table_association.egress_public](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/route_table_association) | resource |
| [aws_s3_bucket.web](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket) | resource |
| [aws_s3_bucket_ownership_controls.web](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_ownership_controls) | resource |
| [aws_s3_bucket_policy.web](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_policy) | resource |
| [aws_s3_bucket_public_access_block.web](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_public_access_block) | resource |
| [aws_s3_object.web](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_scheduler_schedule.checker](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/scheduler_schedule) | resource |
| [aws_security_group.checker](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/security_group) | resource |
| [aws_security_group.nat](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/security_group) | resource |
| [aws_sns_topic.alarms](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/sns_topic) | resource |
| [aws_sns_topic_subscription.email](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/sns_topic_subscription) | resource |
| [aws_ssm_parameter.config](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ssm_parameter) | resource |
| [aws_subnet.egress_private](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/subnet) | resource |
| [aws_subnet.egress_public](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/subnet) | resource |
| [aws_vpc.egress](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/vpc) | resource |
| [aws_vpc_endpoint.egress](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/vpc_endpoint) | resource |
| [aws_vpc_security_group_egress_rule.checker_all](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/vpc_security_group_egress_rule) | resource |
| [aws_vpc_security_group_egress_rule.nat_all](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/vpc_security_group_egress_rule) | resource |
| [aws_vpc_security_group_ingress_rule.nat_from_checker](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/vpc_security_group_ingress_rule) | resource |
| [aws_wafv2_web_acl.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/wafv2_web_acl) | resource |
| [aws_ami.fck_nat](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/ami) | data source |
| [aws_caller_identity.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/caller_identity) | data source |
| [aws_ec2_instance_type_offerings.nat](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/ec2_instance_type_offerings) | data source |
| [aws_iam_policy_document.api](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.checker](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.lambda_assume](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.scheduler](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.scheduler_assume](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.web_bucket](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_partition.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/partition) | data source |
| [aws_region.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/region) | data source |

### Inputs

| Name | Description | Type | Default | Required |
| ---- | ----------- | ---- | ------- | :------: |
| alarm\_emails | Email addresses subscribed to the alarm topic. Each must confirm the subscription from AWS's email. | `list(string)` | `[]` | no |
| alarms\_enabled | Create the SNS topic and the CloudWatch alarms (checker stopped, checker errors, API throttles, DynamoDB throttles). | `bool` | `true` | no |
| api\_memory\_mb | Memory of the API Lambda. | `number` | `128` | no |
| api\_reserved\_concurrency | Reserved concurrency of the API Lambda: a hard cap on its cost if the CloudFront cache is bypassed. null leaves it unreserved (see checker\_reserved\_concurrency). | `number` | `3` | no |
| api\_s3\_key | Key of api.zip in lambda\_s3\_bucket. | `string` | `null` | no |
| api\_zip\_path | Local path to api.zip from an upcheck release. | `string` | `null` | no |
| check\_interval\_minutes | Minutes between checker runs (EventBridge Scheduler). The checker-stopped alarm assumes at most 5. | `number` | `1` | no |
| checker\_memory\_mb | Memory of the checker Lambda. 128 MB slows TLS handshakes enough to distort latency. | `number` | `256` | no |
| checker\_reserved\_concurrency | Reserved concurrency of the checker: 1 keeps runs from overlapping. null leaves it unreserved, for new accounts whose concurrency quota is too low to reserve any. | `number` | `1` | no |
| checker\_s3\_key | Key of checker.zip in lambda\_s3\_bucket. Use a versioned key (e.g. v1.2.0/checker.zip) so a new release updates the function. | `string` | `null` | no |
| checker\_zip\_path | Local path to checker.zip from an upcheck release. Set this and api\_zip\_path, or use lambda\_s3\_bucket with the *\_s3\_key variables. | `string` | `null` | no |
| config\_parameter\_name | Name of an existing SSM parameter holding config.yaml, managed outside this module. Use instead of config\_yaml. | `string` | `null` | no |
| config\_yaml | The contents of config.yaml (endpoints, alerting, site branding); see config.example.yaml. Stored in the SSM String parameter `/NAME/config` (NAME is var.name), which the checker reads on every run. It holds no secrets, but endpoint URLs end up in Terraform state. Set this or config\_parameter\_name. | `string` | `null` | no |
| deletion\_protection\_enabled | Protect the table (a year of history) from deletion. Set false before destroying the module. | `bool` | `true` | no |
| domain\_name | Custom hostname for the status page, e.g. status.example.com. Needs route53\_zone\_id. null serves it on the *.cloudfront.net domain. | `string` | `null` | no |
| egress\_availability\_zone | Availability zone of the egress subnets. null picks the first zone, alphabetically, that offers egress\_nat\_instance\_type. | `string` | `null` | no |
| egress\_nat\_ami\_id | AMI of the NAT instance. null uses the latest fck-nat Amazon Linux 2023 arm64 image (https://fck-nat.dev). Later AMI releases don't replace a running instance. | `string` | `null` | no |
| egress\_nat\_instance\_type | Instance type of the NAT instance. Must be arm64 (Graviton) unless egress\_nat\_ami\_id points at an x86 image. | `string` | `"t4g.nano"` | no |
| egress\_vpc\_cidr | CIDR of the VPC created for the static egress IP. Split into a public and a private half. | `string` | `"10.42.0.0/24"` | no |
| flat\_rate\_plan | Subscribe the distribution to a CloudFront flat-rate pricing plan: FREE, PRO, BUSINESS or PREMIUM. null stays on pay-as-you-go. A plan needs a web ACL, so it turns WAF on. While subscribed the distribution can't be deleted until the billing cycle ends. | `string` | `null` | no |
| flat\_rate\_plan\_approval\_mode | MANUAL leaves a paid plan pending until you approve it in the console; IMMEDIATE starts it (and its charges) at once. FREE always starts at once. Changing it replaces the subscription. | `string` | `"MANUAL"` | no |
| lambda\_s3\_bucket | S3 bucket (in this region) holding the release zips, as an alternative to the *\_zip\_path variables. | `string` | `null` | no |
| log\_retention\_days | Retention of the Lambda log groups. | `number` | `7` | no |
| name | Prefix for every resource name (functions, table, bucket, distribution comment, alarms). Lowercase letters, digits and hyphens, 2-31 characters. | `string` | `"upcheck"` | no |
| permissions\_boundary\_arn | ARN of an IAM policy to set as the permissions boundary of the module's roles, e.g. when the deploying identity may only manage roles that have one. It must allow what the roles need (checker.tf, api.tf). | `string` | `null` | no |
| point\_in\_time\_recovery\_enabled | Continuous backups of the table (35 days). The table holds a few MB, so this costs cents. | `bool` | `true` | no |
| price\_class | CloudFront price class. Ignored with flat\_rate\_plan, which uses PriceClass\_All. | `string` | `"PriceClass_100"` | no |
| route53\_zone\_id | ID of the public Route 53 hosted zone for domain\_name. The module validates an ACM certificate there and adds alias A/AAAA records. | `string` | `null` | no |
| secrets\_kms\_key\_arn | ARN of the customer-managed KMS key that encrypts the secret parameters. Leave null for the default aws/ssm key, which needs no extra grant. | `string` | `null` | no |
| secrets\_parameter\_prefix | Prefix of the notifier secrets: SecureString parameters named `PREFIX` + telegram-bot-token, telegram-chat-id or discord-webhook-url. Create them yourself (aws ssm put-parameter); only names pass through Terraform, never values. Defaults to `/NAME/`. | `string` | `null` | no |
| static\_egress\_ip\_enabled | Run the checker in a VPC behind a NAT instance (fck-nat) with an Elastic IP, so monitored services can allowlist one address. Adds about $7/month (t4g.nano + public IPv4). Single AZ: if it fails, checks fail and the alarms fire. | `bool` | `false` | no |
| table\_read\_capacity | Provisioned read capacity of the DynamoDB table. Provisioned capacity caps the cost; the free tier covers 25. | `number` | `5` | no |
| table\_write\_capacity | Provisioned write capacity of the DynamoDB table. Each endpoint costs about 4 writes per run, so 5 covers the 50-endpoint maximum at one run a minute. | `number` | `5` | no |
| tags | Tags added to every resource that supports them. | `map(string)` | `{}` | no |
| waf\_api\_rate\_limit | Requests allowed per client IP in any 5-minute window before WAF blocks it. Counts every path, not only /api/*: the Free plan can't filter by path. | `number` | `300` | no |
| waf\_enabled | Attach a WAF web ACL with a per-IP rate limit. Off by default: outside a flat-rate plan it costs about $6/month plus $0.60 per million requests (from February 2027, about $7.30/month per protected distribution). Always on with flat\_rate\_plan, which includes it. | `bool` | `false` | no |
| web\_bucket\_force\_destroy | Let terraform destroy delete the site bucket even though it holds objects. | `bool` | `false` | no |
| web\_dist\_path | Local directory holding the extracted web.tar.gz (index.html, assets/). Every file is uploaded to the site bucket, except status.json. null skips the upload, e.g. when another tool syncs the bucket. | `string` | `null` | no |

### Outputs

| Name | Description |
| ---- | ----------- |
| alarm\_topic\_arn | ARN of the SNS topic the alarms notify. null when alarms\_enabled is false. |
| api\_function\_name | Name of the API Lambda function. |
| checker\_function\_name | Name of the checker Lambda function. |
| config\_parameter\_name | SSM parameter the checker reads config.yaml from. |
| distribution\_domain\_name | The distribution's *.cloudfront.net domain name. |
| distribution\_id | ID of the CloudFront distribution, for cache invalidations. |
| egress\_ip | Public IPv4 address the checker's probes come from. null when static\_egress\_ip\_enabled is false. |
| secrets\_parameter\_prefix | Prefix of the SecureString parameters the checker reads notifier secrets from. |
| table\_name | Name of the DynamoDB table. |
| url | URL of the status page. |
| web\_acl\_arn | ARN of the WAF web ACL. null when WAF is off. |
| web\_bucket\_name | Bucket that holds the web app and status.json. Upload the web build here when web\_dist\_path is null. |
<!-- END_TF_DOCS -->
