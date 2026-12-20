# Contributing

Issues and pull requests are welcome. For anything bigger than a fix, open an issue first so
we can agree on the approach.

## Setup

Follow "Local development" in the [README](README.md): Go, Docker, Task, Node and pnpm, then
`task setup`. For the web app alone, `pnpm dev:mock` in `web/` needs no backend at all.

## Before you push

Run the checks for what you changed. CI runs the same on every pull request.

| Changed | Run |
|---|---|
| `app/` | `task check` (lint, unit tests, govulncheck) and `task test:integration` (needs Docker) |
| `web/` | `pnpm check` in `web/` (typecheck, lint, Prettier, tests) and `pnpm build` |
| `app/internal/contract` | `task types`, then commit the regenerated `web/src/api/types.ts` |
| `deploy/terraform/` | see below |

Terraform, from `deploy/terraform/`:

```bash
terraform fmt -recursive
(cd modules/upcheck && terraform init -backend=false && terraform test)   # mocked providers, no AWS
node --test modules/upcheck/functions/functions.test.mjs                  # CloudFront Functions
tflint --init --config "$PWD/.tflint.hcl" && tflint --recursive --config "$PWD/.tflint.hcl"
(cd modules/upcheck && terraform-docs .)                                  # regenerates README.md
```

Validate the examples with `terraform init -backend=false && terraform validate` in each
directory. The module on its own can't be validated, because it expects an `aws.us_east_1`
provider from its caller.

## Guidelines

- Keep the repository deployment-agnostic. No account IDs, domains, state backends, real
  endpoint lists or deploy pipelines. Anything specific to one deployment belongs in that
  deployment's own repository, which calls the module.
- Secrets never go into Terraform variables or state. Pass parameter names, not values.
- The module must stay usable with OpenTofu and Terraform 1.6+. For rules that involve more
  than one variable, use `lifecycle` preconditions, not cross-variable `validation` blocks.
- New module inputs need a description, a sensible default and validation where it helps.
  Regenerate the README with terraform-docs.
- The web build must not depend on a deployment. Anything a deployment customises goes
  through `config.yaml` and `status.json`.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), for
  example `feat(terraform): add ...` or `fix(web): ...`.

## Releases

Maintainers tag `vX.Y.Z` on `main`. The release workflow builds the artifacts and publishes
the GitHub release. A tag with a suffix, such as `v1.2.0-rc.1`, becomes a pre-release.
