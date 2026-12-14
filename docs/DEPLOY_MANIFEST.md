# `mosaic.app.yaml` — deployment manifest contract

`mosaic.app.yaml` at the root of an application repository is the in-repo deployment contract
shared by humans, code agents and the control plane. It declares deployment parameters, domain
and domain approval. Keep the declaration with the application code and submit
it when registering or updating the app. The control plane deploys the registered snapshot;
pushing a change to the repository does not synchronize it. The file can provide non-secret
defaults and secret references.

The parser lives in `packages/core/src/system/deploy/manifest/`. It treats the file as
untrusted input: validation is strict, and an invalid declaration is rejected with stable errors
(field path + reason).

## Complete example

```yaml
# mosaic.app.yaml
name: store-survey
displayName: Store Survey
domains:                       # per-environment domains; uniqueness is pre-checked per instance
  prod: survey.example.com     # an unapproved domain change is never sent to the provider
  staging: [staging.survey.example.com, preview.survey.example.com]
services:                      # exactly one service
  - key: web
    source: { type: git, branch: main }
    build: { pack: dockerfile }
    port: 3100
    healthCheck: /healthz
    volumes:                   # persistent volumes: home for SQLite/uploads; removal forces a pre-deploy confirmation
      - { name: data, mount: /app/data }
env:
  DATABASE_URL:     { kind: secret, required: true, note: "the app's own PG connection string" }
  INTERNAL_TOKEN:   { kind: generate }       # generated at deploy time, nobody fills it in
  SURVEY_PAGE_SIZE: { kind: value, default: "20" }
  OPENAI_API_KEY:   { kind: ref, name: "ai-providers/OPENAI_API_KEY" }
```

## Field reference

### Top level

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Stable application identifier used for permissions and provider resource lookup. Use a lowercase slug of at most 64 characters |
| `displayName` | no | Label for deployment views and MCP summaries, up to 128 characters. Defaults to `name`. An authorized Admin override takes precedence and persists across syncs. Portal reads its display name from the running declaration. |
| `domains` | when using Coolify proxy domains | Environment → one hostname or a list of hostnames for the supplier proxy |
| `origins` | when supplying a runtime origin | Environment → absolute HTTP(S) origin URL used by Core. Supports a Docker hostname, IPv4, bracketed IPv6, or FQDN, with an optional port and trailing slash |
| `environments` | no | Additional environment names for configuration ownership. A deployment needs an origin or at least one proxy domain |
| `services` | yes | Array containing exactly one service |
| `env` | no | Variable name → entry map; the four `env` kinds are below |

For a Git address registered in the registration form, omit `source.url` to use
the selected address, or declare the same URL explicitly. Use `git-deploykey` for
a private repository. For a registered image, declare the same image repository
with the tag to deploy. Coolify's existing resources cannot be reconfigured by a
release that changes the source, build pack, port or health check; Mosaic blocks
that submission rather than building the previous configuration.

Unknown fields are always rejected — the validation is strict because the file is untrusted input.

### `services[i]`

| Field | Required | Meaning |
| --- | --- | --- |
| `key` | yes | Service identifier slug |
| `source` | yes | Origin: `{ type: git, url?, branch? }`, `{ type: git-deploykey, url?, branch? }` or `{ type: image, image }`. When selecting a managed repository, use `git-deploykey` and omit `url` to inherit its SSH address. The deployment key never appears in the declaration. |
| `build` | yes | `{ pack }`, pack ∈ nixpacks / railpack / dockerfile / dockercompose / static |
| `port` | no | Integer 1–65535 |
| `healthCheck` | no | Health-check path starting with `/` |
| `volumes` | no | Array of `{ name, mount }`; `mount` is an absolute path. **Removing a persistent volume forces a confirmation before the deploy** |

### The four `env` kinds

| kind | Meaning | Additional fields allowed |
| --- | --- | --- |
| `secret` | The administrator fills a value per environment on the platform side (goes into secret management, write-only) | `required`, `note` |
| `generate` | Generated at deploy time; nobody fills it in | `note` |
| `value` | A plain value (optionally with a default) | `required`, `default`, `note` |
| `ref` | References a `group/key` in secret management; only the referenced key is injected through the resolution SPI at deploy time — no other key of that group is distributed | `name` (`group/key`, required), `note` |

**The declaration never contains a plaintext secret.** Secret values are maintained per
environment in the platform's secret management; a plaintext value field in the file is rejected
by strict validation. After changing a value, manually redeploy its consumers to apply the change.

## Deployment and application approval

An explicit origin supplies the address for the Core health check and application
declaration. It is independent of supplier proxy domains. Core checks it after
submission and does not follow redirects. Changing the origin of an approved
application requires a new runtime declaration approval before Portal traffic
moves. See the [deployment guide](DEPLOY_APPLICATION_GUIDE.md#声明运行源站).

The deployment control plane reviews domain changes per application and
environment. New domains after the first deployment are held until approval;
removals take effect on the next deployment. A decision applies to a specific
healthy deployment. Removing a volume requires confirmation before deployment.

Gateway entrances and platform grant requests belong in the running application's
[declaration](../examples/application-declarations/README.md). They are reviewed
independently in the **Application Management** detail. The runtime declaration's stable
`appKey` identifies the application for discovery and MF naming; managed
deployments keep their platform-assigned service key. A healthy provider or an approved
domain does not open the Gateway or grant a capability.

The platform injects `MOSAIC_DEPLOYMENT_IDENTITY` into the container for a managed
attempt. Reserve this variable for the platform. See the
[discovery handler example](../examples/application-declarations/tooling.md). If
Core cannot verify which attempt supplies the declaration, it retains the last
approved entries and marks the source unverified.
