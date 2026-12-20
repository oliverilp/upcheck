# Backend architecture

upcheck's backend is two programs, the **checker** (probes endpoints once a minute, stores the
results, publishes `status.json`, sends alerts) and the read-only **API** (history, daily uptime,
incidents). Both are NestJS 12 apps. In AWS each is one Lambda; locally each is a Node process
against DynamoDB Local. The Go backend in `../app` does the same and reads and writes the same
table; this one is meant to replace it.

If you know Spring Boot: a Nest **module** is a `@Configuration` with its `@Bean`s
(`providers`), `@Injectable()` is `@Component`/`@Service`, constructor injection works the same
way, an **abstract class** plays the role of an interface used as an injection token, and the
static module factories (`CheckerModule.forLambda()` / `forLocal()`) play the role of profiles.

## Folder map

```
src/
  domain/        Pure logic, no Nest, no I/O: check results, flap protection, rollups,
                 history bucketing, UTC time helpers. Plain functions and types.
  common/        Small shared helpers: Clock, JSON encoding like Go, Go durations, errors,
                 concurrency limits, the JSON logger.
  config/        config.yaml (embedded at build time) parsed and validated with zod into
                 AppConfig; Environment for the env vars; the local-only DynamoDB guard.
  aws/           One module per AWS client: DynamoDbModule, S3Module, SsmModule.
  store/         Storage. CheckerStore (what the checker writes) and StoreReader (what the API
                 reads) are the tokens; dynamo/ implements them on DynamoDB, memory/ in memory.
  probe/         Prober (token) and HttpProber: one HTTP check, failure reasons from a fixed list.
  notify/        Notifier (token), Telegram, Discord, log and multi notifiers, alert text.
  secrets/       SecretsSource (token): notifier secrets from SSM in Lambda, env vars locally.
  publish/       Publisher (token): status.json to S3 in Lambda, to a file locally.
  checker/       CheckerModule and CheckerService.run(): one round of checks.
  api/           ApiModule: one folder per route (controller, service, query and response DTOs),
                 plus the error filter, JSON encoding and Go-style query parsing they share.
  devseed/       DevSeedModule: creates the DynamoDB Local table and seeds a year of fake history.
  lambda/        The two Lambda handlers (dist/api/index.mjs, dist/checker/index.mjs).
  local/         The local programs: api, checker and devsetup (dist/local/*.mjs).
test/            Test setup shared by every folder: DynamoDB Local in Testcontainers, quiet logs.
build/           The Rolldown/Vitest plugin that embeds ../app/config.yaml.
```

`packages/contract` (next to `backend/`) holds the zod schemas of `status.json` and the API
responses. The web app and the backend import the same schemas; types come from `z.infer`.

## Organising rules

1. **One module per feature**, in its own folder, named `<feature>.module.ts`. A module imports
   what it needs and exports only its tokens.
2. **One class per file**, named after it in kebab case with Nest's suffixes:
   `history.controller.ts`, `daily.service.ts`, `incidents-query.dto.ts`, `api-exception.filter.ts`.
3. **I/O sits behind an abstract class** used as the injection token (`CheckerStore`,
   `StoreReader`, `Prober`, `Notifier`, `Publisher`, `SecretsSource`, `Clock`). Services inject the
   abstract class; the module binds the implementation with `useClass`, `useFactory` or
   `useExisting`. Implementations `implements` the abstract class (like a Java interface) rather
   than extending it. Implementations that take plain values (a table name, a URL) are built in a
   `useFactory` instead of being `@Injectable()`.
4. **Where it runs is a provider choice.** Lambda and local differ only in which module factory
   the entry point picks (`CheckerModule.forLambda()` / `forLocal()`, `PublishModule.toS3()` /
   `toFile()`, `NotifyModule.forLambda()` / `forLocal()`). No `if (isLambda)` in services.
5. **Pure logic is plain functions** in `domain/` (or next to the feature, like
   `buildSnapshot`), tested without Nest. Services orchestrate: read, call the functions, write.
6. **Errors carry context like Go's `%w`**: `wrapError('daily rollups of a', error)`. Failure
   reasons and public messages never contain URLs.
7. **Behave like the Go backend.** Where the platform differs (query parsing, JSON escaping,
   status texts, durations), a small helper reproduces Go's behaviour and says so in its comment.

## Request flow in the API

```
Fastify ─▶ ZodValidationPipe (query DTO) ─▶ KnownEndpointPipe ─▶ controller ─▶ service ─▶ StoreReader
   ▲                                                                   │
   └── JsonResponseInterceptor ◀── ZodSerializerInterceptor (contract) ◀┘
any exception ─▶ ApiExceptionFilter ─▶ {"error":{"code","message"}}, Cache-Control: no-store
```

The success `Cache-Control` is a `@Header` on each route. The filter also turns Nest's
"no route" error into a JSON 404, or a 405 with `Allow: GET, HEAD` when the path exists for GET.

## How to add an API route

Say `GET /api/summary?ep=<id>`:

1. Add the response schema to `packages/contract/src/schemas.ts` and export its type.
2. Create `src/api/summary/`:
   - `summary-query.dto.ts`: `class SummaryQueryDto extends createZodDto(z.object({ ... }))`.
     Give every rule the error message the API should return (it becomes
     `400 invalid_parameter`). Reuse `countParam` for 1..N integers.
   - `summary-response.dto.ts`: `class SummaryResponseDto extends createZodDto(summaryResponseSchema)`.
   - `summary.service.ts`: `@Injectable()`, injects `StoreReader` (and `Clock`, `AppConfig` if
     needed), returns the contract type.
   - `summary.controller.ts`: `@Controller('api/summary')`, one `@Get()` with
     `@Header('Cache-Control', CacheControl.summary)` and `@ZodSerializerDto(SummaryResponseDto)`;
     add `KnownEndpointPipe` to `@Query(...)` if it takes `ep`.
3. Add the cache value to `CacheControl` in `json-reply.ts`, and the controller and service to
   `ApiModule`.
4. Test it in `api.test.ts` through `createTestApiApp(bulk)` and `app.inject(...)`.

## How to add a notifier

Say Slack, with a webhook URL secret:

1. `config/app-config.ts`: add `'slack'` to `NOTIFIER_NAMES` (config.yaml then accepts it).
2. `secrets/secret-key.ts`: add `slackWebhookUrl: 'slack-webhook-url'` to `SecretKey` and to
   `KEYS_BY_NOTIFIER`. Locally it is read from `SLACK_WEBHOOK_URL`, in Lambda from the SSM
   parameter `<prefix>slack-webhook-url`.
3. `notify/slack-notifier.ts`: `class SlackNotifier implements Notifier`, built from plain values;
   send with `postJson(...)` and pass the secrets to redact, so they never appear in errors.
4. `notify/configured-notifiers.ts`: add the `case 'slack'` that reads its secrets and builds it.
   TypeScript reports the missing case until you do.
5. Test it in `notify.test.ts` against a local HTTP server, including that the secret never
   shows up in an error message.

## How to add a store method

1. Add the abstract method to the role that needs it: `CheckerStore` (written by the checker)
   or `StoreReader` (read by the API). Take an optional `signal?: AbortSignal` last.
2. Implement it in `store/memory/memory-store.ts` first: it is the reference the tests trust.
3. Describe the behaviour in `store/testing/store-behaviour.suite.ts`. The same suite runs
   against `MemoryStore` (unit tests) and `DynamoStore` (integration tests), so the two can't
   drift apart.
4. Implement it in `store/dynamo/dynamo-store.ts`. Keys come from `dynamo/keys.ts` and item
   conversions from `dynamo/items.ts`; keep every read a `Query` (no `Scan`), and paginate with
   `queryAll`. If you add an attribute or key prefix, update `docs/backend-spec.md` and the Go
   store too, since both backends share the table.

## Tests

- **Vitest**, files next to the code: `*.test.ts` are unit tests, `*.integration.test.ts` need
  Docker. `pnpm test` runs the unit project, `pnpm test:integration` both.
- **Pure functions** (`domain/`, `failure-reason`, `buildSnapshot`, `generateHistory`) are tested
  directly, often table-driven with `it.each`.
- **Services** are tested through Nest: `Test.createTestingModule({ imports: [TheModule] })`
  and `.overrideProvider(Token).useValue(fake)` for the I/O tokens, as in
  `checker.service.test.ts`. The API is tested over HTTP with Fastify's `inject` on an app
  from `api/testing/test-api-app.ts` (in-memory store, fixed clock).
- **Real I/O stays real where it is cheap**: the prober and notifiers run against local HTTP(S)
  servers; the publishers against a temporary directory.
- **The store** has one shared behaviour suite (`store/testing/store-behaviour.suite.ts`), run
  against `MemoryStore` and, in the integration project, against `DynamoStore` on
  `amazon/dynamodb-local:3.3.0`, started once per run by `test/dynamodb-local.global-setup.ts`.
  Each test gets its own table.
- Nest's logs are off in tests (`test/quiet-nest-logger.setup.ts`); a test about logging spies on
  `Logger.prototype`.
- Decorator metadata comes from `tsconfig.json`. After changing `experimentalDecorators` or
  `emitDecoratorMetadata`, clear Vitest's cache (`rm -rf node_modules/.vite`).

## Build

`pnpm build` runs Rolldown (`rolldown.config.ts`): one minified ESM file per program, with source
maps. Decorators and their metadata are compiled from `tsconfig.json`; class names are kept
because Nest uses them. Nest's optional packages (microservices, websockets, class-validator,
Swagger, Fastify plugins) stay external: they are only imported by features upcheck doesn't use.
`../app/config.yaml` is embedded at build time, so rebuild after changing it.
