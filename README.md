# upcheck

A small uptime monitor and public status page. A checker probes your HTTP endpoints every
minute, keeps a year of history in DynamoDB and publishes a `status.json` snapshot. A
read-only API serves history, daily uptime and incidents. A React page shows it all. In
AWS, both programs run as arm64 Node.js Lambdas, deployed with the Terraform module in this
repository. Locally, they run as ordinary processes against DynamoDB Local.

Nothing in a release is tied to one deployment. Endpoints, alerting and branding are read
at runtime, so every deployment runs the same release artifacts.

```
web/                React status page (Vite). See web/README.md.
packages/contract/  The API contract: zod schemas and types shared by web/ and backend/.
backend/            The checker and the API in TypeScript (Hono, Lambda nodejs24.x).
                    See backend/ARCHITECTURE.md.
deploy/terraform/   Terraform/OpenTofu module (modules/upcheck) and examples
scripts/            package.py: reproducible release artifacts
```

## Architecture

```mermaid
flowchart LR
  visitor([Visitor]) --> cf[CloudFront<br/>+ optional WAF]
  cf -- "/*" --> s3[(S3<br/>web app + status.json)]
  cf -- "/api/*" --> api[API Lambda<br/>function URL]
  api -- Query --> ddb[(DynamoDB)]
  sched[EventBridge Scheduler<br/>every minute] --> checker[Checker Lambda]
  checker -- config.yaml, secrets --> ssm[(SSM Parameter Store)]
  checker --> ddb
  checker -- status.json --> s3
  checker -. probes .-> endpoints([Your endpoints])
  checker -. alerts .-> notifiers([Telegram / Discord])
```

- The **checker** runs once a minute. It reads `config.yaml` from SSM, probes every
  endpoint, stores the results, publishes `status.json` to S3 and sends alerts.
- The **API** answers history, daily-uptime and incident queries from DynamoDB. It is
  reachable only through CloudFront, which caches its answers.
- The **web app** is static files in the same bucket. It reads `status.json` for the
  current state and branding, and the API for history.

## Deploy to AWS

You need an AWS account, Terraform 1.6+ (or OpenTofu), AWS credentials for the CLI, and
`gh` or `curl` to fetch a release. The shortest path is
[`deploy/terraform/examples/basic`](deploy/terraform/examples/basic):

```bash
cd deploy/terraform/examples/basic

VERSION=v1.0.0
mkdir -p artifacts/web
gh release download "$VERSION" --repo oliverilp/upcheck --dir artifacts
(cd artifacts && sha256sum -c SHA256SUMS)   # macOS: shasum -a 256 -c SHA256SUMS
tar -xzf artifacts/web.tar.gz -C artifacts/web

$EDITOR config.yaml        # your endpoints, alerting and branding
terraform init
terraform apply
```

The `url` output is the status page. The first `status.json` appears within a minute.

- **Your own domain:** [`examples/custom-domain`](deploy/terraform/examples/custom-domain)
  adds an ACM certificate and Route 53 records. It can also turn on a static egress IP and
  a CloudFront flat-rate plan.
- **Every input:** the [module README](deploy/terraform/modules/upcheck/README.md).
- **Upgrading:** download the new release, point the module `ref` at the same tag, and
  apply.

Notifier secrets never go through Terraform. Store them as SecureString parameters under
the module's prefix (default `/upcheck/`), and the checker reads them at runtime:

```bash
aws ssm put-parameter --type SecureString --name /upcheck/telegram-bot-token --value '...'
aws ssm put-parameter --type SecureString --name /upcheck/telegram-chat-id --value '...'
aws ssm put-parameter --type SecureString --name /upcheck/discord-webhook-url --value '...'
```

### Costs

Rough monthly figures for one deployment with about 20 endpoints checked every minute and a
modestly visited page. Prices vary by region; check the
[AWS Pricing Calculator](https://calculator.aws/) for yours.

| Item | Per month | Notes |
|---|---|---|
| Lambda, EventBridge Scheduler | $0 to $0.40 | About 43,000 checker runs. Inside the Lambda and Scheduler free tiers. |
| DynamoDB, 5 RCU / 5 WCU provisioned | $0 to $3 | Free under the always-free 25/25 tier, if nothing else in the account uses it. |
| S3 | about $0.25 | One `status.json` upload a minute. |
| CloudFront | $0 | The always-free tier covers 1 TB and 10 million requests. |
| CloudWatch alarms and logs | about $0.50 | Five alarm metrics. Logs are kept 7 days. |
| SSM Parameter Store | $0 | Standard parameters. |
| **Total, defaults** | **about $1** | |
| Static egress IP (optional) | about $7 | t4g.nano NAT instance plus a public IPv4 address. |
| WAF (optional) | about $6 + $0.60 per million requests | About $7.30 per protected distribution from February 2027. Included in a flat-rate plan. |

### Guardrails

A public status page shouldn't be able to run up a bill. The module ships these by default:

- **Reserved concurrency.** The checker is capped at 1, so runs never overlap. The API is
  capped at 3, so even uncached traffic can't scale it up.
- **Cache key allowlist.** A CloudFront Function strips every query parameter the API
  doesn't read, and all cookies. Random query strings get answers from the cache instead of
  invoking the Lambda. The API sets `s-maxage` on every answer (60 s, or 1 h for daily
  uptime).
- **Provisioned DynamoDB.** A fixed capacity puts a ceiling on the table's cost. Throttling
  sets off an alarm, not an invoice.
- **Alarms.** These notify an SNS topic, with optional email subscriptions:
  - the checker stopped running
  - the checker fails
  - API or table throttling
  - the NAT instance is unhealthy
- **No retries.** A failed run isn't retried, which would count the same minute twice.
- **Optional WAF.** It adds a per-IP rate limit on `/api/*`.
- **Optional flat-rate plan.** It puts CloudFront and WAF under a fixed monthly price with
  no overage charges. The distribution uses only managed policies and two cache behaviours,
  so it fits even the Free plan's limits. Read the eligibility rules and the destroy caveat
  in the module README first.

**New accounts:** the default Lambda concurrency quota is often 10, and Lambda always keeps
10 unreserved, so any reserved concurrency fails to apply. Set
`checker_reserved_concurrency = null` and `api_reserved_concurrency = null` until Service
Quotas raises the limit, then put them back.

## Configuration

`config.yaml` lists the endpoints and sets alerting and branding.
[`backend/config.example.yaml`](backend/config.example.yaml) documents every field:

- **Endpoints:** id, name, group, URL, method, expected status codes, timeout and an
  optional keyword.
- **`alerting`:** the flap-protection thresholds and the notifiers.
- **`site`:**
  - `url`, which alerts link to
  - `title`, shown in the header, the footer and the browser tab
  - `description`, the page's meta description
  - `logoUrl`, replacing the default mark

The checker reads `config.yaml` at the start of every run:

- **Locally**, from the file named by `UPCHECK_CONFIG_FILE` (default `backend/config.yaml`,
  gitignored).
- **In AWS**, from the SSM parameter named by `UPCHECK_CONFIG_PARAMETER`. The module creates
  it from `config_yaml`.

Edits take effect on the next run, with no rebuild or restart. If a new version doesn't
parse, the checker keeps using the last good one and reports the error, so the
checker-errors alarm fires.

The API reads no config. It knows the endpoints from the checker's saved state. Branding
reaches the web app through `status.json`.

Endpoint URLs never appear in `status.json`, the API or incident reasons. Reasons come from
a fixed set of strings such as `HTTP 502 Bad Gateway` or `Timed out after 10s`.

Environment variables (see `.env.example` for local values):

| Variable | Used by | Default | Meaning |
|---|---|---|---|
| `AWS_ENDPOINT_URL_DYNAMODB` | all | (unset in AWS) | DynamoDB Local, e.g. `http://localhost:8000`. Local runs refuse to start without it unless given `--allow-remote-aws`. |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | all | | Dummy values locally. |
| `UPCHECK_DYNAMODB_PORT` | docker compose | `8000` | Host port of DynamoDB Local. |
| `UPCHECK_TABLE` | all | `upcheck` | DynamoDB table name. |
| `UPCHECK_CONFIG_FILE` | checker (local), devsetup | `config.yaml` | Local config file, relative to `backend/`. |
| `UPCHECK_CONFIG_PARAMETER` | checker (Lambda) | | SSM parameter holding `config.yaml`. Required in Lambda. |
| `UPCHECK_STATUS_FILE` | checker (local) | `../web/public/status.json` | Where the local checker writes `status.json`, relative to `backend/`. |
| `UPCHECK_API_ADDR` | api (local) | `:8080` | Listen address. |
| `UPCHECK_BUCKET`, `UPCHECK_STATUS_KEY` | checker (Lambda) | key `status.json` | S3 location of `status.json`. |
| `UPCHECK_SSM_PREFIX` | checker (Lambda) | `/upcheck/` | Prefix of the notifier secrets in SSM. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DISCORD_WEBHOOK_URL` | checker (local) | | Notifier secrets for `--notify=config`. |

In Lambda, the checker reads the notifier secrets from SSM as SecureStrings:
`<prefix>telegram-bot-token`, `<prefix>telegram-chat-id` and `<prefix>discord-webhook-url`.
It reads only the ones the enabled notifiers need: on the first run, again whenever the
notifier list changes, and on every run while a read fails. Alerts are held until it works.

## Local development

### Requirements

- Node 26 and pnpm 12 (`.nvmrc`; see `web/README.md`)
- Docker, for DynamoDB Local and the integration tests
- [Task](https://taskfile.dev) (`brew install go-task`)
- Python 3, for `task package`
- For the Terraform module: Terraform 1.6+, [tflint](https://github.com/terraform-linters/tflint)
  and [terraform-docs](https://terraform-docs.io)

### Quick start

```bash
task setup      # backend/config.yaml and .env from the examples, pnpm install, DynamoDB Local, table with TTL, a year of fake history
task dev        # API on :8080 and the checker every 15 s, rebuilt when the code changes
cd web && pnpm dev   # http://localhost:5173 with real data
```

`task setup` is safe to run again: it keeps an existing `backend/config.yaml` and `.env`.
`task db:reset` wipes the local table and seeds it again.

To watch an incident open and close, use the `local-demo` endpoint from the example config.
It checks `http://localhost:9999`. With nothing listening there, it goes down after two
failed checks. Start a server and it recovers on the next check:

```bash
python3 -m http.server 9999
```

The checker logs one `state_change` line and one `alert` line for each transition. Locally,
alerts are only logged. Pass `--notify=config` to send them through the configured
notifiers too, for example `task dev:checker -- --notify=config`.

#### If a port is taken

- **The API (8080).** Set `UPCHECK_API_ADDR` in `.env`, for example
  `UPCHECK_API_ADDR=:18080`, and point Vite at it with `VITE_API_PROXY_TARGET`
  (`web/vite.config.ts`).
- **DynamoDB Local (8000).** Move its host port with `UPCHECK_DYNAMODB_PORT` in `.env` and
  keep `AWS_ENDPOINT_URL_DYNAMODB` in step. That lets several checkouts run side by side.

### Tasks

| Task | What it does |
|---|---|
| `task setup` | First-time setup (see above). |
| `task dev` | DynamoDB Local, then the API and the checker (every 15 s) together, rebuilt on change. |
| `task dev:api` / `task dev:checker` | One of them. `task dev:checker -- --once` runs a single round. |
| `task db:up` / `db:down` / `db:seed` / `db:reset` | Manage DynamoDB Local and its data (kept in a Docker volume). |
| `task test` | Backend unit tests (Vitest). No Docker needed. |
| `task test:integration` | Also runs the shared store suite against DynamoDB Local 3.3.0 in Testcontainers. |
| `task build` | Builds `backend/dist/api/index.mjs` and `backend/dist/checker/index.mjs` (plus the local bundles in `backend/dist/local/`) and prints their SHA-256. |
| `task package` | Everything a release has: `dist/checker.zip`, `dist/api.zip`, `dist/web.tar.gz` and `dist/SHA256SUMS`. |
| `task check` | Typecheck, ESLint, Prettier and unit tests for `packages/contract`, `backend/` and `web/`. |

## How it works

**Checker** (one run per minute; EventBridge Scheduler in AWS):

1. It loads `config.yaml`, then reads every endpoint's saved state and the last 23 hourly
   rollups while probing all endpoints in parallel. Redirects aren't followed, and each
   check uses a fresh connection.
2. Flap protection: an endpoint goes down after `failureThreshold` consecutive failures
   (default 2) and comes back up after `recoveryThreshold` successes (default 1). The
   incident starts at the first failed check. A new endpoint that comes up isn't an incident.
3. It stores the raw check and adds it to the hourly and daily rollups. A status change is
   written in one transaction with its incident and the alert it owes. An endpoint removed
   from the config is retired: its open incident is closed and its state deleted.
4. It publishes `status.json` (S3 with `Cache-Control: public, max-age=30`, or the local
   file), then sends the owed alerts (this run's and any earlier ones still owed) one after
   another, a second apart.

One endpoint's failure doesn't stop the others. An alert is cleared only once it has been
sent. A failed send (a timeout, a 5xx, or a 429 whose `Retry-After` is over 10 s) is retried
on the next run, so alerts are delivered at least once. With two notifiers, a send that
failed on one is retried on both, so the other may get it twice. An incident closes only
once, so two overlapping runs can't both send "back up". A run stops itself after 50 s.

**API** (`GET` and `HEAD` only; JSON errors `{"error":{"code","message"}}`):

| Route | Data | Cache-Control |
|---|---|---|
| `/api/history?ep=<id>&range=24h\|7d\|30d\|1y` | at most 300 points: 24h from raw checks in 5-minute steps, 7d and 30d from hourly rollups (1 h and 3 h steps), 1y from daily rollups (2-day steps) | `public, s-maxage=60` |
| `/api/daily?days=1..90` | daily uptime of every endpoint, oldest first, `null` for days without checks | `public, s-maxage=3600` |
| `/api/incidents?limit=1..100&ep=<optional id>` | newest first, with `durationSec` | `public, s-maxage=60` |

The known endpoints are the ones with a saved state, listed from the table and cached for
30 seconds. The contract lives in `packages/contract` (`@upcheck/contract`): zod schemas for
`status.json` and every API response, with the TypeScript types inferred from them. The web
app validates every response with them, and the backend builds its responses with the types.

**Storage**: one DynamoDB table (`PK`, `SK`, TTL on `ttl`, provisioned 5/5). Raw checks
are kept 14 days and hourly rollups 400 days. Daily rollups, states and incidents are kept
indefinitely. Every read is a Query. The key layout is in
`backend/src/store/dynamo/keys.ts`.

**Logs**: JSON from Powertools Logger, with the fields `level`, `message`, `timestamp` and
`service`. Useful metric filters: `run failed`, `config load failed`, `state_change`,
`alert` and `notifier setup failed`.

## Releases

Pushing a `v*` tag runs [`.github/workflows/release.yml`](.github/workflows/release.yml).
It builds the artifacts with `scripts/package.py` and attaches them to a GitHub release:

| Artifact | Contents |
|---|---|
| `checker.zip`, `api.zip` | The Lambda bundles: one `index.mjs` each, every dependency included (`nodejs24.x`, arm64, handler `index.handler`). |
| `web.tar.gz` | The built web app, without `status.json`. |
| `SHA256SUMS` | Checksums of the three files above. |

The artifacts are reproducible. `task package` on the tagged commit, with the Node version
in `.nvmrc` and the pnpm version in `package.json`, gives the same checksums: dependencies
come from the lockfile, and the archives use fixed timestamps, permissions and file order.
CI runs on every pull request. Neither workflow has AWS credentials, and nothing in this
repository deploys.

## License

[MIT](LICENSE)
