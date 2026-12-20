# upcheck

A small uptime monitor and public status page. A checker probes your HTTP endpoints every
minute, keeps a year of history in DynamoDB and publishes a `status.json` snapshot. A
read-only API serves history, daily uptime and incidents. A React page shows it all. In
AWS, both Go programs run as arm64 Lambdas; locally, they run as ordinary processes against
DynamoDB Local. `backend/` is a TypeScript (NestJS) rewrite of the Go backend that uses the
same table; see [TypeScript backend](#typescript-backend-backend).

```
web/                React status page (Vite). See web/README.md.
app/                Go backend: cmd/checker, cmd/api, cmd/devsetup, internal/...
backend/            TypeScript backend (NestJS 12 on Fastify). See backend/ARCHITECTURE.md.
packages/contract/  zod schemas of status.json and the API, shared by web/ and backend/
docs/               backend-spec.md (contract and data model), gatus-frontend-analysis.md
```

## Requirements

- Go 1.26 (`go.mod` pins the patched 1.26.12 toolchain; the `go` command downloads it if needed)
- Docker, for DynamoDB Local and the integration tests
- [Task](https://taskfile.dev) (`brew install go-task`)
- golangci-lint v2, for `task lint` only (`brew install golangci-lint`)
- Node 26 and pnpm 12 for the web app and the TypeScript backend (`nvm use` reads `.nvmrc`)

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
to `:8080` (`web/vite.config.ts`), so point it there too: `VITE_API_PROXY_TARGET=http://localhost:18080 pnpm dev`.
Likewise `UPCHECK_DYNAMODB_PORT` in `.env` moves DynamoDB Local off port 8000 (set
`AWS_ENDPOINT_URL_DYNAMODB` to match), for example to run a second checkout next to this one.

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

**API** (`GET` only; errors are JSON with `Cache-Control: no-store`, and the web app relies only
on their status: 400 for a bad parameter, 404 for an unknown endpoint):

| Route | Data | Cache-Control |
|---|---|---|
| `/api/history?ep=<id>&range=24h\|7d\|30d\|1y` | at most 300 points: 24h from raw checks in 5-minute steps, 7d and 30d from hourly rollups (1 h and 3 h steps), 1y from daily rollups (2-day steps) | `public, s-maxage=60` |
| `/api/daily?days=1..90` | daily uptime of every endpoint, oldest first, `null` for days without checks | `public, s-maxage=3600` |
| `/api/incidents?limit=1..100&ep=<optional id>` | newest first, with `durationSec` | `public, s-maxage=60` |

The JSON contract lives in `packages/contract`: zod schemas with types inferred from them,
imported by `web/` and `backend/`. The Go structs in `app/internal/contract` follow it, except
for the error body (Go's is `{"error":{"code","message"}}`).

**Storage**: one DynamoDB table (`PK`, `SK`, TTL on `ttl`, provisioned 5/5). Raw checks
are kept 14 days and hourly rollups 400 days. Daily rollups, states and incidents are kept
indefinitely. Every read is a Query. See `docs/backend-spec.md` for the key layout and
access patterns.

## TypeScript backend (`backend/`)

The same checker, API and dev setup as `app/`, written in TypeScript with NestJS 12 on Fastify.
It reads and writes the same DynamoDB table with the same keys and TTLs, publishes the same
`status.json` and serves the same API routes, so the status page works the same on either. It
doesn't copy the Go backend's details where the framework's defaults are simpler: errors are
Nest's `{"statusCode","message","error"}`, config.yaml durations are one number and unit
(`10s`, `2500ms`), and config errors are zod's. `backend/ARCHITECTURE.md` explains the layout
and how to extend it.

```bash
nvm use           # Node 26
task be:setup     # like `task setup`, plus pnpm install and the build
task be:dev       # API on UPCHECK_API_ADDR (default :8080) and the checker every 15 s
cd web && pnpm dev
```

| Task | What it does |
|---|---|
| `task be:setup` | First-time setup, seeding with the TypeScript dev seed. |
| `task be:dev` | DynamoDB Local, then the API and the checker together. |
| `task be:dev:api` / `be:dev:checker` | One of them. `task be:dev:checker -- --once` runs a single round; the flags are the Go checker's (`--interval 15s`, `--notify=log\|config`, `--allow-remote-aws`). |
| `task be:devsetup -- --seed` | Create the table and load a year of fake history (`--reset` deletes it first). |
| `task be:test` / `be:test:integration` | Vitest unit tests; integration also runs the DynamoDB store against DynamoDB Local in Testcontainers. |
| `task be:build` | Bundles `backend/dist/{api,checker}/index.mjs` (Lambda) and `backend/dist/local/*.mjs` with Rolldown. |
| `task be:check` | `pnpm check` for backend/, packages/contract and web/: typecheck, ESLint, Prettier, tests. |

**Deploying the TypeScript Lambdas** instead of the Go ones changes only the runtime settings;
the table, bucket, SSM parameters, environment variables, schedule and IAM permissions stay as
described below.

- Runtime `nodejs24.x`, architecture arm64, handler `index.handler`. The zip holds one file,
  `index.mjs` from `backend/dist/checker/` or `backend/dist/api/` (about 0.6 MB zipped; the AWS
  SDK is bundled, not taken from the runtime). Add `index.mjs.map` and
  `NODE_OPTIONS=--enable-source-maps` if you want TypeScript line numbers in stack traces.
- Memory: start at 512 MB and measure. A cold start loads a 2.2–2.4 MB bundle and builds the Nest
  app (about 150–200 ms on a laptop, several times that on a small Lambda); warm invocations reuse it.
- The API's function URL must use **InvokeMode `BUFFERED`** (not `RESPONSE_STREAM` as for Go):
  the handler goes through `@fastify/aws-lambda`, which returns the whole response. The largest
  response (daily uptime of every endpoint) is tens of KB, far below the 6 MB buffered limit.
- The checker reads the SSM secrets once per cold start, like the Go one. If that fails, the checks
  still run, and every invocation fails with the setup error until the next cold start.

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
