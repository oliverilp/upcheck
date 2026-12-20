# upcheck

A small uptime monitor and public status page. A checker probes your HTTP endpoints every
minute, keeps a year of history in DynamoDB and publishes a `status.json` snapshot. A
read-only API serves history, daily uptime and incidents. A React page shows it all. In
AWS, both programs run as arm64 Lambdas; locally, they run as ordinary processes against
DynamoDB Local.

```
web/                React status page (Vite). See web/README.md.
packages/contract/  The API contract: zod schemas and types shared by web/ and backend/.
backend/            The checker and the API in TypeScript (Hono, Lambda nodejs24.x).
                    See backend/ARCHITECTURE.md.
```

## Requirements

- Node 26 and pnpm 12 (`.nvmrc`; see `web/README.md`)
- Docker, for DynamoDB Local and the integration tests
- [Task](https://taskfile.dev) (`brew install go-task`)

## Quick start

```bash
task setup      # backend/config.yaml and .env from the examples, pnpm install, DynamoDB Local, table with TTL, a year of fake history
task dev        # API on :8080 and the checker every 15 s, rebuilt when the code changes
cd web && pnpm dev   # http://localhost:5173 with real data
```

`task setup` is safe to run again: it keeps an existing `backend/config.yaml` and `.env`.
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

### If a port is taken

- **The API (8080).** Set `UPCHECK_API_ADDR` in `.env`, for example
  `UPCHECK_API_ADDR=:18080`, and point Vite at it with `VITE_API_PROXY_TARGET`
  (`web/vite.config.ts`).
- **DynamoDB Local (8000).** Move its host port with `UPCHECK_DYNAMODB_PORT` in `.env` and
  keep `AWS_ENDPOINT_URL_DYNAMODB` in step. That lets several checkouts run side by side.

## Configuration

`backend/config.yaml` is gitignored. Copy `backend/config.example.yaml`, which documents
every field. It lists:

- the endpoints: id, name, group, URL, method, expected status codes, timeout and an
  optional keyword;
- the flap-protection thresholds;
- the notifiers;
- an optional `site.url` that alerts link to.

The config is validated and embedded in the bundles **at build time**. A missing or
invalid config fails `task build`, not the first start. Rebuild and redeploy after editing
it; `task dev` rebuilds by itself.

The API bundle gets only the endpoint ids. Endpoint URLs never appear in `status.json`, the
API or incident reasons. Reasons come from a fixed set of strings such as
`HTTP 502 Bad Gateway` or `Timed out after 10s`.

Environment variables (see `.env.example`):

| Variable | Used by | Default | Meaning |
|---|---|---|---|
| `AWS_ENDPOINT_URL_DYNAMODB` | all | (unset in AWS) | DynamoDB Local, e.g. `http://localhost:8000`. Local runs refuse to start without it unless given `--allow-remote-aws`. |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | all | | Dummy values locally. |
| `UPCHECK_DYNAMODB_PORT` | docker compose | `8000` | Host port of DynamoDB Local. |
| `UPCHECK_TABLE` | all | `upcheck` | DynamoDB table name. |
| `UPCHECK_STATUS_FILE` | checker (local) | `../web/public/status.json` | Where the local checker writes `status.json`. |
| `UPCHECK_API_ADDR` | api (local) | `:8080` | Listen address. |
| `UPCHECK_BUCKET`, `UPCHECK_STATUS_KEY` | checker (Lambda) | key `status.json` | S3 location of `status.json`. |
| `UPCHECK_SSM_PREFIX` | checker (Lambda) | `/upcheck/` | Prefix of the SSM SecureString parameters. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DISCORD_WEBHOOK_URL` | checker (local) | | Notifier secrets for `--notify=config`. |

In Lambda, notifier secrets come from SSM Parameter Store as SecureStrings:
`<prefix>telegram-bot-token`, `<prefix>telegram-chat-id` and `<prefix>discord-webhook-url`.
Only the parameters the enabled notifiers need are read, on the first invocation of each
Lambda container. A failed read is retried on the next invocation, and alerts are held
until it works.

## Tasks

| Task | What it does |
|---|---|
| `task setup` | First-time setup (see above). |
| `task dev` | DynamoDB Local, then the API and the checker (every 15 s) together, rebuilt on change. |
| `task dev:api` / `task dev:checker` | One of them. `task dev:checker -- --once` runs a single round. |
| `task db:up` / `db:down` / `db:seed` / `db:reset` | Manage DynamoDB Local and its data (kept in a Docker volume). |
| `task test` | Backend unit tests (Vitest). No Docker needed. |
| `task test:integration` | Also runs the shared store suite against DynamoDB Local 3.3.0 in Testcontainers. |
| `task build` | Builds `backend/dist/api/index.mjs` and `backend/dist/checker/index.mjs` (plus the local bundles in `backend/dist/local/`) and prints their SHA-256. |
| `task check` | Typecheck, ESLint, Prettier and unit tests for `packages/contract`, `backend/` and `web/`. |

## How it works

**Checker** (one run per minute; EventBridge in AWS):

1. It reads every endpoint's saved state and the last 23 hourly rollups while probing all
   endpoints in parallel. Redirects aren't followed, and each check uses a fresh connection.
2. Flap protection: an endpoint goes down after `failureThreshold` consecutive failures
   (default 2) and comes back up after `recoveryThreshold` successes (default 1). The
   incident starts at the first failed check. A new endpoint that comes up isn't an incident.
3. It stores the raw check and adds it to the hourly and daily rollups. A status change is
   written in one transaction with its incident and the alert it owes.
4. It publishes `status.json` (S3 with `Cache-Control: public, max-age=30`, or the local
   file), then sends the owed alerts (this run's and any earlier ones still owed) one after
   another, a second apart.

One endpoint's failure doesn't stop the others. An alert is cleared only once it has been
sent. A failed send (a timeout, a 5xx, or a 429 whose `Retry-After` is over 10 s) is retried
on the next run, so alerts are delivered at least once. With two notifiers, a send that
failed on one is retried on both, so the other may get it twice. An incident closes only
once, so two overlapping runs can't both send "back up".

**API** (`GET` and `HEAD` only; JSON errors `{"error":{"code","message"}}`):

| Route | Data | Cache-Control |
|---|---|---|
| `/api/history?ep=<id>&range=24h\|7d\|30d\|1y` | at most 300 points: 24h from raw checks in 5-minute steps, 7d and 30d from hourly rollups (1 h and 3 h steps), 1y from daily rollups (2-day steps) | `public, s-maxage=60` |
| `/api/daily?days=1..90` | daily uptime of every endpoint, oldest first, `null` for days without checks | `public, s-maxage=3600` |
| `/api/incidents?limit=1..100&ep=<optional id>` | newest first, with `durationSec` | `public, s-maxage=60` |

The contract lives in `packages/contract` (`@upcheck/contract`): zod schemas for
`status.json` and every API response, with the TypeScript types inferred from them. The web
app validates every response with them, and the backend builds its responses with the types.

**Storage**: one DynamoDB table (`PK`, `SK`, TTL on `ttl`, provisioned 5/5). Raw checks
are kept 14 days and hourly rollups 400 days. Daily rollups, states and incidents are kept
indefinitely. Every read is a Query. The key layout is in
`backend/src/store/dynamo/keys.ts`.

## Deploying (not in this repo yet)

Terraform and CI are out of scope for now. What the infrastructure needs:

- **Both functions**: `nodejs24.x` on arm64, handler `index.handler`. Each deployment zip
  holds a single file, `backend/dist/api/index.mjs` or `backend/dist/checker/index.mjs`,
  with every dependency bundled, the AWS SDK included.
- **Checker Lambda**: about 256 MB (128 MB slows TLS handshakes enough to distort latency)
  and a timeout of at least 60 s; a run stops itself after 50 s. Run it every minute from
  EventBridge with **async retries set to 0**, so a failed run never counts a minute twice.
  Environment: `UPCHECK_TABLE`, `UPCHECK_BUCKET`, `UPCHECK_SSM_PREFIX`. IAM permissions:
  - the table: `dynamodb:Query`, `PutItem`, `UpdateItem`, `DeleteItem`, `TransactWriteItems`;
  - the `status.json` object: `s3:PutObject`;
  - the parameters: `ssm:GetParameters`, plus `kms:Decrypt` for their key.
- **API Lambda**: a function URL with the default InvokeMode `BUFFERED`, behind
  CloudFront at `/api/*`. The cache key should include only the query strings `ep`,
  `range`, `days` and `limit`. Environment: `UPCHECK_TABLE`. IAM: `dynamodb:Query` on the
  table.
- **Site**: `web/dist` and `status.json` in S3 behind the same CloudFront distribution.
- **Logs**: JSON from Powertools Logger, with the fields `level`, `message`, `timestamp`
  and `service`. Useful metric filters: `run failed`, `state_change`, `alert` and
  `notifier setup failed`.
