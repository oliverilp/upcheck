# Example: basic

upcheck on its `*.cloudfront.net` domain, with the default guardrails and alarms. No WAF, no
custom domain, no static IP.

```bash
cd deploy/terraform/examples/basic

# 1. Fetch a release and check it
VERSION=v1.0.0
mkdir -p artifacts/web
gh release download "$VERSION" --repo oliverilp/upcheck --dir artifacts
(cd artifacts && sha256sum -c SHA256SUMS)   # macOS: shasum -a 256 -c SHA256SUMS
tar -xzf artifacts/web.tar.gz -C artifacts/web

# 2. List your endpoints and branding
$EDITOR config.yaml

# 3. Optional: notifier secrets (only names reach Terraform)
aws ssm put-parameter --type SecureString --name /upcheck/telegram-bot-token --value '...'
aws ssm put-parameter --type SecureString --name /upcheck/telegram-chat-id --value '...'

# 4. Deploy
terraform init
terraform apply -var 'alarm_emails=["you@example.com"]'
```

The first `status.json` appears within a minute of the apply. Until then the page shows
that it is waiting for data.

To upgrade, download the new release into `artifacts/` and apply again. Use the module
from the same release tag, so the module and the binaries match.

To change endpoints or branding, edit `config.yaml` and apply. The checker picks it up on
its next run.

To tear it down, see "Destroying" in the [module README](../../modules/upcheck/README.md).
