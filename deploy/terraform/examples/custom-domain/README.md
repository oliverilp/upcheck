# Example: custom domain

upcheck on your own domain, for example `status.example.com`. The domain needs a public
Route 53 hosted zone in the same account. The module creates the ACM certificate in
us-east-1, validates it through DNS and adds A/AAAA alias records.

Two optional extras are wired to variables:

- `static_egress_ip_enabled = true` probes from one Elastic IP (output `egress_ip`), for
  services behind an allowlist. About $7/month.
- `flat_rate_plan = "FREE"` (or `PRO`, ...) subscribes the distribution to a CloudFront
  flat-rate plan. It turns WAF on. Read the plan's eligibility rules and the destroy caveat
  in the [module README](../../modules/upcheck/README.md) first.

```bash
cd deploy/terraform/examples/custom-domain

VERSION=v1.0.0
mkdir -p artifacts/web
gh release download "$VERSION" --repo oliverilp/upcheck --dir artifacts
(cd artifacts && sha256sum -c SHA256SUMS)   # macOS: shasum -a 256 -c SHA256SUMS
tar -xzf artifacts/web.tar.gz -C artifacts/web

$EDITOR config.yaml.tftpl   # endpoints and branding; site.url is filled in from domain_name

cat > terraform.tfvars <<'TFVARS'
domain_name     = "status.example.com"
route53_zone_id = "Z0123456789EXAMPLE"
alarm_emails    = ["you@example.com"]
TFVARS

terraform init
terraform apply
```

Certificate validation usually takes a few minutes, and a new distribution takes a few
more to deploy.
