# upcheck

A small uptime monitor and public status page. A checker probes your HTTP endpoints every
minute, keeps a year of history in DynamoDB and publishes a `status.json` snapshot. A
read-only API serves history, daily uptime and incidents. A React page shows it all. In
AWS, both programs run as arm64 Lambdas; locally, they run as ordinary processes against
DynamoDB Local. There are two backends with the same features: the original in Go
(`app/`, kept for reference) and its TypeScript replacement (`backend/`).

```
web/                React status page (Vite). See web/README.md.
packages/contract/  The API contract: zod schemas and types shared by web/ and backend/.
app/                Go backend: cmd/checker, cmd/api, cmd/devsetup, internal/...
backend/            TypeScript backend (Hono, Lambda nodejs24.x). See backend/ARCHITECTURE.md.
docs/               backend-spec.md (contract and data model), gatus-frontend-analysis.md
```

## Requirements

- Go 1.26 (`go.mod` pins the patched 1.26.12 toolchain; the `go` command downloads it if needed)
- Docker, for DynamoDB Local and the integration tests
- [Task](https://taskfile.dev) (`brew install go-task`)
- golangci-lint v2, for `task lint` only (`brew install golangci-lint`)
- Node 26 and pnpm 12 for the web app and the TypeScript backend (see `web/README.md`)

## Quick start

```bash
task setup      # config.yaml and .env from the examples, DynamoDB Local, table with TTL, a year of fake history
task dev        # API on :8080 and the checker every 15 s
cd web && pnpm install && pnpm dev   # http://localhost:5173 with real data
```

`task setup` is safe to run again: it keeps an existing `app/config.yaml` and `.env`.
`task db:reset` wipes the local table and seeds it again.

To watch an incident open and close, use the `local-demo` endpoint from the example config:
it checks `http://localhost:9999`. With nothing listening there it goes down after two
failed checks. Then start a server and it recovers on the next check:

```bash
python3 -m http.server 9999
```

The checker logs one `state_change` line and one `alert` line for each transition. Locally,
alerts are only logged. Pass `--notify=config` to send them through the configured
notifiers too, for example `task dev:checker -- --notify=config`.

### If port 8080 is taken

Set `UPCHECK_API_ADDR` in `.env`, for example `UPCHECK_API_ADDR=:18080`. Vite proxies `/api`
to `:8080` (`web/vite.config.ts`), so the web app needs the same change there.

## Configuration

`app/config.yaml` is gitignored. Copy `app/config.example.yaml`, which documents every field.
It lists the endpoints (id, name, group, URL, method, expected status codes, timeout and an
optional keyword), the flap-protection thresholds, the notifiers and an optional `site.url`
that alerts link to.

Both binaries **embed** `config.yaml` at build time, so rebuild and redeploy both after
changing it. Endpoint URLs never appear in `status.json`, the API or incident reasons.
Reasons come from a fixed set of strings such as `HTTP 502 Bad Gateway` or
`Timed out after 10s`.

Environment variables (see `.env.example`):

| Variable | Used by | Default | Meaning |
|---|---|---|---|
| `AWS_ENDPOINT_URL_DYNAMODB` | all | (unset in AWS) | DynamoDB Local, e.g. `http://localhost:8000`. Local runs refuse to start without it unless given `--allow-remote-aws`. |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | all | | Dummy values locally. |
| `UPCHECK_TABLE` | all | `upcheck` | DynamoDB table name. |
| `UPCHECK_STATUS_FILE` | checker (local) | `../web/public/status.json` | Where the local checker writes `status.json`. |
| `UPCHECK_API_ADDR` | api (local) | `:8080` | Listen address. |
| `UPCHECK_BUCKET`, `UPCHECK_STATUS_KEY` | checker (Lambda) | key `status.json` | S3 location of `status.json`. |
| `UPCHECK_SSM_PREFIX` | checker (Lambda) | `/upcheck/` | Prefix of the SSM SecureString parameters. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DISCORD_WEBHOOK_URL` | checker (local) | | Notifier secrets for `--notify=config`. |

In Lambda, notifier secrets are read once per cold start from SSM Parameter Store as
SecureStrings: `<prefix>telegram-bot-token`, `<prefix>telegram-chat-id` and
`<prefix>discord-webhook-url`. Only the parameters the enabled notifiers need are read.

## Tasks

| Task | What it does |
|---|---|
| `task setup` | First-time setup (see above). |
| `task dev` | DynamoDB Local, then the API and the checker (every 15 s) together. |
| `task dev:api` / `task dev:checker` | One of them. `task dev:checker -- --once` runs a single round. |
| `task db:up` / `db:down` / `db:seed` / `db:reset` | Manage DynamoDB Local and its data (kept in a Docker volume). |
| `task test` | Unit tests with the race detector. No Docker needed. |
| `task test:integration` | Also runs the DynamoDB store against DynamoDB Local in testcontainers. |
| `task lint` | golangci-lint v2 (config in `app/.golangci.yml`). |
| `task vuln` | govulncheck. |
| `task build` | Builds `app/dist/{api,checker}/bootstrap` for `provided.al2023` on arm64 and prints their SHA-256. Builds are reproducible. |
| `task check` | Lint, unit tests and govulncheck. |

## How it works

**Checker** (one run per minute; EventBridge in AWS):
1. It reads every endpoint's saved state and the last 23 hourly rollups while probing all
   endpoints in parallel. Redirects aren't followed, and each check uses a fresh connection.
2. Flap protection: an endpoint goes down after `failureThreshold` consecutive failures
   (default 2) and comes back up after `recoveryThreshold` successes (default 1). The
   incident starts at the first failed check. A new endpoint that comes up isn't an incident.
3. It stores the raw check and adds it to hourly and daily rollups. Status changes are
   written in one transaction with the incident.
4. It publishes `status.json` (S3 with `Cache-Control: public, max-age=30`, or the local
   file), then sends one alert per saved status change.

One endpoint's failure doesn't stop the others. A failed alert doesn't undo the status
change, so the same outage is never alerted twice.

**API** (`GET` only; JSON errors `{"error":{"code","message"}}`):

| Route | Data | Cache-Control |
|---|---|---|
| `/api/history?ep=<id>&range=24h\|7d\|30d\|1y` | at most 300 points: 24h from raw checks in 5-minute steps, 7d and 30d from hourly rollups (1 h and 3 h steps), 1y from daily rollups (2-day steps) | `public, s-maxage=60` |
| `/api/daily?days=1..90` | daily uptime of every endpoint, oldest first, `null` for days without checks | `public, s-maxage=3600` |
| `/api/incidents?limit=1..100&ep=<optional id>` | newest first, with `durationSec` | `public, s-maxage=60` |

The contract lives in `packages/contract` (`@upcheck/contract`): zod schemas for
`status.json` and every API response, with the TypeScript types inferred from them. The web
app and the TypeScript backend import it. The Go structs in `app/internal/contract` must
keep producing the same JSON.

**Storage**: one DynamoDB table (`PK`, `SK`, TTL on `ttl`, provisioned 5/5). Raw checks
are kept 14 days and hourly rollups 400 days. Daily rollups, states and incidents are kept
indefinitely. Every read is a Query. See `docs/backend-spec.md` for the key layout and
access patterns.

## TypeScript backend (`backend/`)

The Go backend rewritten in TypeScript, as a [Hono](https://hono.dev) app in a
functional style. It has no classes, and its dependencies are passed in explicitly.
[`backend/ARCHITECTURE.md`](backend/ARCHITECTURE.md) has the folder map, the rules, and
how to add a route, a notifier or a store method.

It does what the Go version does, with the same DynamoDB table layout, `status.json` and
API shapes (`packages/contract`), env vars and flags. It doesn't copy Go's wire-level
details, so small things differ:

- JSON is plain `JSON.stringify` (no `\u003c` escaping);
- a repeated query parameter is a 400 rather than "first value wins", and other methods
  than GET and HEAD get a 404 rather than a 405;
- config errors read `endpoints[0].name: is required`, and durations take one unit
  (`10s`, `2500ms`, `1m`);
- "Timed out after" reasons show one decimal (`2.5s`, `10.2s`).

```bash
task be:setup     # backend/config.yaml and .env from the examples, DynamoDB Local, pnpm install, table, fake history
task be:dev       # API on UPCHECK_API_ADDR and the checker every 15 s, rebuilt when the code changes
cd web && pnpm dev
```

| Task | What it does |
|---|---|
| `task be:dev:api` / `task be:dev:checker` | One of them; `task be:dev:checker -- --once` runs a single round. |
| `task be:db:seed` / `be:db:reset` | Create (or recreate) the local table and load a year of fake history. |
| `task be:test` | Unit tests (Vitest). No Docker needed. |
| `task be:test:integration` | Also runs the shared store suite against DynamoDB Local 3.3.0 in Testcontainers. |
| `task be:build` | Builds `backend/dist/api/index.mjs` and `backend/dist/checker/index.mjs` (plus the local bundles in `backend/dist/local/`) and prints their SHA-256. |
| `task be:check` | Typecheck, ESLint, Prettier and unit tests, for the backend and `packages/contract`. |

`backend/config.yaml` (gitignored, copied from `backend/config.example.yaml`) has the same
fields as `app/config.yaml`. It is validated and embedded **at build time**, so a missing
or invalid config fails `task be:build` rather than the first start. Rebuild after editing
it; `task be:dev` does that by itself.

DynamoDB Local's host port can be moved with `UPCHECK_DYNAMODB_PORT` in `.env` (keep
`AWS_ENDPOINT_URL_DYNAMODB` in step). That lets several checkouts run side by side.

### Deploying the TypeScript backend

Everything in the next section still applies, except:

- **Runtime.** Both functions use **`nodejs24.x` on arm64**, with handler
  **`index.handler`**. Each deployment zip holds a single file:
  `backend/dist/api/index.mjs` or `backend/dist/checker/index.mjs`. Every dependency is
  bundled, including the AWS SDK.
- **API function.** Its function URL uses the default **InvokeMode `BUFFERED`** (Hono's
  `handle`), not `RESPONSE_STREAM`. CloudFront and the cache key don't change.
- **Checker function.** Give it a timeout of at least 60 s, since a run stops itself after
  50 s. It reads the SSM parameters during init, so the init phase needs the same
  `ssm:GetParameters` and `kms:Decrypt` permissions.
- **Unchanged.** The environment variables, IAM permissions, EventBridge schedule (async
  retries 0) and memory size stay the same.
- **Log format.** Logs are JSON from Powertools Logger, not Go's slog. The fields are
  `level`, `message`, `timestamp` and `service`, instead of `level`, `msg` and `time`.
  Log metric filters or alarms that match on `msg` need updating. The messages themselves
  (`run failed`, `state_change`, `alert`, `notifier setup failed`) and their attributes
  are the same.

## Deploying (not in this repo yet)

Terraform, CI and the Docker images are out of scope for now. What the infrastructure needs:

- **Checker Lambda**: `provided.al2023`, arm64, handler `bootstrap`, about 256 MB (128 MB
  slows TLS handshakes enough to distort latency). Run it every minute from EventBridge
  with **async retries set to 0**, so a failed run never counts a minute twice.
  Environment: `UPCHECK_TABLE`, `UPCHECK_BUCKET`, `UPCHECK_SSM_PREFIX`. IAM permissions:
  - the table: `dynamodb:Query`, `PutItem`, `UpdateItem`, `DeleteItem`, `TransactWriteItems`;
  - the `status.json` object: `s3:PutObject`;
  - the parameters: `ssm:GetParameters`, plus `kms:Decrypt` for their key.
- **API Lambda**: a function URL with **InvokeMode `RESPONSE_STREAM`**, behind CloudFront
  at `/api/*`. The cache key should include only the query strings `ep`, `range`, `days`
  and `limit`. IAM: `dynamodb:Query` on the table.
- **Site**: `web/dist` and `status.json` in S3 behind the same CloudFront distribution.
