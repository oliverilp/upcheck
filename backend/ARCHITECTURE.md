# backend/ architecture

The TypeScript backend is two programs, the **checker** and the read-only **API**, plus a
dev setup tool. Each one runs as an AWS Lambda function in production and as a plain Node
process locally. It replaces the Go backend in `app/`, which stays for reference: the
features, `status.json` and the DynamoDB table layout are the same, but it doesn't copy
Go's wire-level details (JSON escaping, duration syntax, error message formats).

The style is functional:

- No classes, except `Error` subclasses.
- No dependency-injection container and no hidden singletons.
- Every I/O boundary is a type made of functions, plus a factory that builds it.
- Every dependency is passed in explicitly.

ESLint enforces the rules in this document (`eslint.config.js`).

## Folder map

```
src/
  shared/    technical helpers that know nothing about upcheck: time (EpochSeconds),
             durations, concurrency, errors, the Logger type
  domain/    the core model and pure logic: check results, states, flap protection, rollups
  config/    config.yaml: types, the zod schema (defaults and validation), helpers
  store/     storage types (CheckerStore, StoreReader, Store) and two implementations:
               dynamo/   a single DynamoDB table (layout in dynamo/keys.ts)
               memory/   in-memory, for tests
             store-suite.ts is the behaviour suite both must pass
  probe/     the HTTP prober (undici) and the fixed list of failure reasons
  notify/    alert text, and the Telegram, Discord and log notifiers
  publish/   status.json to S3 or to a local file
  secrets/   notifier credentials from env vars or SSM Parameter Store
  checker/   runChecker(deps): one round of checks; buildSnapshot (pure)
  api/       createApi(deps): the Hono app
               history/    /api/history and the series bucketing (pure)
               daily/      /api/daily
               incidents/  /api/incidents
               http.ts     shared by the routes: error body, query validation, Cache-Control
  aws/       wiring the entry points share: env var names, the local-only guard, the
             Powertools logger and the AWS client factories
  dev/       fake history for DynamoDB Local (devsetup --seed)
  main/      the composition roots: api.lambda.ts, api.local.ts, checker.lambda.ts,
             checker.local.ts, devsetup.ts
  testing/   fakes and helpers built from the feature types (test files only)
  types/     ambient declarations (the embedded config module)
build/       the tsdown plugin that validates and embeds config.yaml
scripts/     the cold-start measurement
```

## Rules

### Features and their public API

Every folder under `src/` is a feature. Its `index.ts` is its public API. A feature may
import another feature only through that feature's `index.ts`, and only if the table below
allows it. Inside a feature, files import each other freely.

| Feature                      | May import                                            |
| ---------------------------- | ----------------------------------------------------- |
| shared                       | (nothing)                                             |
| domain, config, aws, publish | shared                                                |
| store                        | domain, shared                                        |
| probe                        | config, domain, shared                                |
| secrets                      | config, shared                                        |
| notify                       | config, domain, secrets, shared                       |
| checker                      | config, domain, store, probe, publish, notify, shared |
| api, dev                     | config, domain, store, shared                         |
| testing                      | everything except api, checker, aws, dev, main        |
| main                         | everything                                            |

The table lives in `FEATURES` in `eslint.config.js`, and `eslint-plugin-boundaries` enforces
it. Test files may also import `src/testing/index.ts`.

The checker doesn't know about the API, and the API doesn't know about the checker. Both
know `store`, which is the contract between them, just as the DynamoDB table is in
production.

### I/O boundaries are types of functions

Every boundary is a type made of functions plus a factory that returns one:

```ts
export type Publisher = { publish(statusJson: string, signal?: AbortSignal): Promise<void> }
export function createS3Publisher({ putObject, bucket, key }: S3PublisherDeps): Publisher
export function createFilePublisher(path: string): Publisher
```

`Store`, `Prober`, `Notifier`, `Publisher`, `Secrets` and `Logger` all follow this
pattern.

- **No `this`.** A factory closes over its dependencies. An implementation is an object
  literal, so a test can spread it and replace one method:
  `{ ...store, states: () => Promise.reject(error) }`.
- **Cancellation.** Methods take a trailing `signal?: AbortSignal`.
- **Narrow AWS dependencies.** Where a feature needs one AWS call, it takes a function
  rather than a client, for example `putObject(input, signal)` or
  `getParameters(input, signal)`. The tests then pass plain functions.
  `createDynamoStore({ client, table })` takes the client, because it uses many commands.

### Explicit deps

Everything a unit of work needs arrives in a typed `deps` object:

```ts
export type CheckerDeps = { config; store; prober; publisher; notifier; clock; logger }
export async function runChecker(deps: CheckerDeps, signal?: AbortSignal): Promise<RunResult>

export type ApiDeps = { config; store; clock; logger }
export function createApi(deps: ApiDeps): Hono
```

The time comes from `clock: () => Date`, never from `Date.now()` in logic, so tests control
it.

### Composition roots

`src/main/*.ts` are the only files that:

- read environment variables and command-line flags (ESLint forbids `process.env` and
  `process.argv` elsewhere in `src/`);
- create AWS clients (with the factories in `aws/`);
- choose implementations (S3 or file publisher, SSM or env secrets, log or real notifiers).

| Entry               | Runs as                           | Builds                                                      |
| ------------------- | --------------------------------- | ----------------------------------------------------------- |
| `api.lambda.ts`     | Lambda, function URL (`BUFFERED`) | `handle(createApi(deps))`                                   |
| `api.local.ts`      | `node dist/local/api.mjs`         | `@hono/node-server` on `UPCHECK_API_ADDR`                   |
| `checker.lambda.ts` | Lambda, EventBridge every minute  | `runChecker` per invocation, S3, SSM                        |
| `checker.local.ts`  | `node dist/local/checker.mjs`     | a loop (`--once`, `--interval`, `--notify`), file publisher |
| `devsetup.ts`       | `node dist/local/devsetup.mjs`    | create or reset the table, `--seed`                         |

The local entry points refuse to run unless `AWS_ENDPOINT_URL_DYNAMODB` points at this
machine. `--allow-remote-aws` overrides this for the API and the checker. Devsetup has no
override.

### State

A module holds no mutable state. ESLint forbids top-level `let` and `var`. Every value
that changes lives in a closure created by a factory (the memory store's maps, for
example), so two instances never share it.

**The one exception is the Lambda entry points.** `api.lambda.ts` and `checker.lambda.ts`
build their dependencies once, at cold start, in top-level `const`s:

- the AWS clients;
- the Hono app;
- in the checker, the notifier, after one SSM read done with top-level `await`.

Warm invocations reuse them. This is how Lambda is meant to be used: connections and
decrypted secrets survive between invocations, and SSM is read once per cold start, not
once a minute.

These bindings are never reassigned. They are the deps object written out at the module's
top level, and only in these two files.

If the checker's notifier setup fails (a missing parameter, say), the checks still run.
The error is kept in `setup.error` and fails every invocation, so a broken alert setup
can't go unnoticed.

### Pure logic stays pure

Logic with no I/O is a plain function, tested with plain values and no fakes:

- flap protection and rollups (`domain/`);
- history bucketing (`api/history/series.ts`);
- `buildSnapshot`, `alertText` and `humanDuration`;
- the config schema;
- the fake history generator (`dev/`).

### Conventions

- **Times** are `EpochSeconds`: whole UTC seconds as numbers. The API and `status.json`
  write them with `toRfc3339` (`2026-12-20T10:30:15Z`).
- **JSON** is plain `JSON.stringify` (`c.json` in the API). The contract's schemas define
  the shapes; the web app validates every response with them.
- **Errors** are wrapped with context, `wrapError('put check a', error)`, and several are
  joined with `joinErrors`. The probe never passes an error message on: reasons come from
  the fixed list in `probe/reasons.ts`, chosen by `error.code`, because messages can
  contain private URLs and reasons are public.
- **config.yaml** is validated with zod at build time. The `build/embed-config.ts` plugin
  embeds the result as the `virtual:upcheck-config` module, so bundles contain neither the
  YAML parser nor the schema. A missing or invalid config fails the build.

### The Lambda adapter

The API Lambda uses `handle` from `@hono/aws-lambda` behind a function URL with the default
`InvokeMode BUFFERED`. Responses are small JSON, so streaming would bring nothing, and
`handle` is a plain async function that tests can call with an event.

## How to…

### Add an API route

1. Add the query and response schemas to `packages/contract` (`zod/mini`, with the error
   messages the API returns) and export them.
2. Create `src/api/<name>/routes.ts`:

   ```ts
   export function statsRoutes({ config, store, clock }: ApiDeps) {
     return new Hono().get('/api/stats', validQuery(statsQuerySchema), async (c) => {
       const { days } = c.req.valid('query')
       const body: StatsResponse = { ... }
       return c.json(body, 200, { 'Cache-Control': CACHE.stats })
     })
   }
   ```

   Add an `index.ts` that exports it, and a `CACHE` entry in `api/http.ts`.

3. Register it in `api/app.ts`: `app.route('/', statsRoutes(deps))`.
4. Test it in `api/api.test.ts` with `app.request(...)`, and use it in the web app through
   `web/src/api/queries.ts` (add an MSW handler in `web/src/mocks/handlers.ts`).

The pieces in `api/http.ts` handle the cross-cutting concerns:

- `validQuery` returns the 400 `invalid_parameter`;
- `unknownEndpoint` returns the 404 `endpoint_not_found`;
- `app.onError` returns the 500;
- `app.notFound` returns the 404 `not_found` (for unknown paths and for methods other than
  GET and HEAD).

### Add a notifier

1. Add the name to `NOTIFIER_NAMES` in `config/types.ts`.
2. Add its secrets to `SecretKey` and `secretKeysFor` in `secrets/secrets.ts`. Locally the
   env var is the key in upper case with underscores. In Lambda it is the SSM parameter
   `<prefix><key>`.
3. Write `createXNotifier({ fetch, ... }): Notifier` in `notify/notifiers.ts`. Send with
   `post` and wrap failures with `redacted(name, error, [secrets...])`, so a credential
   never reaches an error message or a log.
4. Build it in `notifiersFromConfig`.
5. Add tests in `notify/notify.test.ts`: the request body, and add it to the "credentials
   never appear in errors" table.

### Add a store method

1. Add it to the right type in `store/types.ts`: `CheckerStore` (the checker's writes and
   reads) or `StoreReader` (the API).
2. Describe the behaviour in `store/store-suite.ts`. The suite runs against both
   implementations.
3. Implement it in `memory/memory-store.ts` and `dynamo/dynamo-store.ts`. Keys come from
   `dynamo/keys.ts` and item mapping from `dynamo/items.ts`. Every read must be a Query:
   no Scan, and no GetItem in a loop.
4. Run `pnpm test`, then `pnpm test:integration` against DynamoDB Local.

## Tests

| Kind        | Files                                                   | Runs with                               | Needs   |
| ----------- | ------------------------------------------------------- | --------------------------------------- | ------- |
| Unit        | `src/**/*.test.ts`, `build/*.test.ts`, next to the code | `pnpm test` (Vitest project `unit`)     | nothing |
| Integration | `src/**/*.int.test.ts`                                  | `pnpm test:integration` (both projects) | Docker  |

- **No mocking library.** Fakes are built from the same function types as the real
  implementations:
  - `createMemoryStore`;
  - `createScriptedProber`, `createRecordingPublisher` and `createRecordingNotifier`;
  - `createRecordingLogger`;
  - `testConfig`.

  They live in `src/testing/`, which only test files may import. To make one method fail,
  spread the fake and replace that method.

- **Real servers.** HTTP is tested against real local servers (`node:http`, `node:https`,
  `node:http2`), with the test certificate in `src/probe/testdata/`. Nothing is
  intercepted.
- **The shared store suite.** `store/store-suite.ts` describes how a store behaves. The
  memory store runs it as a unit test. The DynamoDB store runs it in
  `dynamo-store.int.test.ts`, against `amazon/dynamodb-local:3.3.0`, started once per run
  by Testcontainers (`src/testing/dynamodb-local.ts`, a Vitest `globalSetup`). Each test
  file creates its own tables and deletes them afterwards.
- **The Lambda path.** It is covered without AWS: `api.test.ts` calls the `handle`
  adapter with function URL events.

## Build

`pnpm build` (tsdown, on Rolldown) writes one self-contained ESM file per entry, with
config.yaml embedded:

- `dist/api/index.mjs` and `dist/checker/index.mjs`: the Lambda functions, for
  `nodejs24.x` on arm64, handler `index.handler`. They are minified, with every dependency
  bundled, the AWS SDK included.
- `dist/local/{api,checker,devsetup}.mjs`: the local processes, with source maps.

`package.json` lists `"sideEffects": ["./src/main/**"]`, so modules a bundle doesn't use
(the config parser, for example) are left out of it.
