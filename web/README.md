# upcheck web

The status page: a React single-page app that reads the checker's `status.json` snapshot and the
read-only API (`/api/history`, `/api/daily`, `/api/incidents`). Their schemas and types come
from `@upcheck/contract` (`../packages/contract`), shared with the backend.

One build serves every deployment. The title, description and logo come from `status.json`
(`site`, set in the checker's `config.yaml`). Until it loads, or if it fails, the page shows
the default `upcheck` branding.

Stack: Vite 8, React 19, TypeScript 6, TanStack Router and Query, Tailwind CSS 4 with shadcn/ui
(Base UI), Recharts, zod/mini, Vitest and MSW.

## Setup

Node 26 and pnpm 12 (the version is pinned in `package.json`):

```bash
nvm use               # reads .nvmrc (26.15.1)
npm i -g pnpm@12      # Node 25+ no longer ships corepack
pnpm install
```

## Run it

| Command         | What it does                                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev:mock` | Dev server on <http://localhost:5173> with mocked data (MSW). No backend needed.                                                                                                      |
| `pnpm dev`      | Dev server against the real backend: `/api` is proxied to `http://localhost:8080`, and `/status.json` is read from `public/status.json`, which the local checker writes (gitignored). |
| `pnpm build`    | Type-checks, then builds to `dist/`. Mocks are never included.                                                                                                                        |
| `pnpm preview`  | Serves `dist/` on <http://localhost:4173>, with the same `/api` proxy.                                                                                                                |

If the API listens somewhere else (`UPCHECK_API_ADDR`), point the proxy at it with
`VITE_API_PROXY_TARGET`, in the shell or in `.env.local`:
`VITE_API_PROXY_TARGET=http://localhost:18080 pnpm dev`.

### Mock scenarios

Under `pnpm dev:mock`, add `?mock=<scenario>` to any URL. The choice is kept for the browser tab
(sessionStorage) and shown in the footer; `?mock=default` goes back.

| Scenario         | What you see                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `default`        | Six endpoints in three groups: one down, one unknown, some unstable days, past incidents. |
| `stale`          | The snapshot is 9 minutes old, so the stale-data banner shows.                            |
| `empty`          | No endpoints and no incidents.                                                            |
| `api-down`       | `status.json` works; every `/api` call fails with an HTML 502, like a broken proxy.       |
| `status-missing` | `status.json` returns 404; the API still works.                                           |
| `slow`           | Every response takes 2.5 s, to see loading states.                                        |
| `branded`        | `status.json` sets a custom title, description and logo, as a deployment's config would.  |

The mocks run in a service worker. Where service workers are blocked (some embedded browsers),
they fall back to patching `fetch` in the page, so requests don't show in the Network panel.

## Check it

| Command          | What it does                                                            |
| ---------------- | ----------------------------------------------------------------------- |
| `pnpm check`     | Everything CI should run: typecheck, lint, Prettier check and tests.    |
| `pnpm test`      | Vitest once (jsdom, MSW in Node). `pnpm test:watch` to keep it running. |
| `pnpm typecheck` | `tsc -b`, including the type tests (`*.test-d.ts`).                     |
| `pnpm lint`      | ESLint (flat config).                                                   |
| `pnpm format`    | Prettier, with Tailwind class sorting.                                  |

Bundle budget: the JavaScript loaded for `/` stays under 150 KB gzip. Recharts is only loaded by
the endpoint page's charts.

## Layout

```
src/
  api/          fetch client, query options (schemas and types: @upcheck/contract)
  components/   layout (header, footer, banners), common pieces, ui/ (shadcn)
  features/     overview, endpoint (charts, stats, events), incidents
  lib/          formatting, time, status colours, search params, storage, theme
  mocks/        MSW handlers, fixtures and scenarios (dev:mock and tests only)
  routes/       TanStack Router file routes
```
