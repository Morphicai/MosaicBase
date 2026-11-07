# Cache integration verification example

A real Cache integration script maintained by the platform developers — not a step in the default CMS install. It currently covers `cache-contract`/`cache-remote` against Core's service cache interface. Earlier technology selection is in the [historical research note](../../docs/history/research/INFRASTRUCTURE_ABSTRACTION.md); the default support matrix is in [infrastructure](../../docs/INFRASTRUCTURE.md).

## Preconditions

Use a standalone temporary Core with its own data, built and started following the [development entry](../../zh-CN/README.md#%E5%BC%80%E5%8F%91%E5%85%A5%E5%8F%A3). The schema is managed by the normal migrations — no legacy SQL import. The script neither bootstraps the platform nor registers services.

The temporary workspace must register the two test service identities `partner-service` and `marketing-service` with `cache:read`/`cache:write`, plus keep the script's unregistered identity. Starting or reviving the two deferred businesses is not required for those test identities. A default CMS install does not guarantee these registrations exist, so a fresh install cannot claim cache acceptance on the strength of this script alone.

The script needs the same `SERVICE_TOKEN_SECRET` as the temporary Core and an `OPTIMUS_API_URL` pointing at that Core. It holds platform-level signing capability, so it is for maintainers in an isolated acceptance environment only: a real sub-application receives only its own derived key and never shares the platform master key. Configuration is injected through a protected environment — never passed as command arguments or written into reports.

## Run

Prepare the values above in `packages/optimus-api/.env.local` of this temporary workspace, then:

```sh
pnpm --filter @mosaic-base/cache-remote... build
mx-env run --no-global -f packages/optimus-api/.env.local -- node examples/infra-demo/run.mjs
```

The example imports workspace build outputs directly and does not assume these packages are published anywhere. It injects from the current `.env.local` rather than relying on the older `pnpm verify:infra-demo` entry, which reads the package-level `.env`.

What it actually checks: `set`/`get`/`has`/`delete`/TTL, isolation between the two service identities on identical namespace/key pairs, and that a write from an unregistered identity is rejected server-side (HTTP 403) with no cache side effect at all. Exit code 0 means everything passed; a missing required environment variable (exit code 2) or a failed assertion returns non-zero. The checks read and write a real test cache, so confirm the target before running.

New scenarios belong in this same script: add a `runXxxScenarios()` and one more call in `main()`, then verify the contract, permissions and cleanup scope for that scenario separately. An existing example never proves that a new infrastructure domain has shipped.
