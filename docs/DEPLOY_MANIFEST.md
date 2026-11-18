# `mosaic.app.yaml` — deployment manifest contract

`mosaic.app.yaml` at the root of an application repository is the in-repo deployment contract
shared by humans, code agents and the control plane. It declares deployment parameters, domain
governance and integration re-approval. Keep the declaration with the application code and submit
it when registering or updating the app. The control plane deploys the registered snapshot;
pushing a change to the repository does not synchronize it. The file can provide non-secret
defaults and secret references.

The parser lives in `packages/optimus-api/src/system/deploy/manifest/`. It treats the file as
untrusted input: validation is strict, and an invalid declaration is rejected with stable errors
(field path + reason).

## Complete example

```yaml
# mosaic.app.yaml
name: store-survey
domains:                       # per-environment domains; uniqueness is pre-checked per instance
  prod: survey.example.com     # an unapproved domain change is never sent to the provider
  staging: [staging.survey.example.com, preview.survey.example.com]
services:                      # array (exactly 1 element in the MVP; web + worker later)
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
grants:
  - code: auth:introspect
    reason: "identify WeChat-login shoppers and store managers"   # approval basis; must not be empty
```

## Field reference

### Top level

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Application identifier: lowercase letters/digits/hyphen slug, ≤ 64 chars |
| `domains` | yes | Environment → domain map. One domain or an array of domains per environment. The first deployment uses the registered domains; later additions wait for approval, and removals take effect on deployment |
| `services` | yes | Service array. **The MVP validates exactly 1 element**; two or more are rejected with "single service only" |
| `env` | no | Variable name → entry map; the four `env` kinds are below |
| `grants` | no | Array of requested platform capabilities; every entry needs a non-empty `reason` |

Unknown fields are always rejected — the validation is strict because the file is untrusted input.

### `services[i]`

| Field | Required | Meaning |
| --- | --- | --- |
| `key` | yes | Service identifier slug |
| `source` | yes | Origin: `{ type: git, url?, branch? }`, `{ type: git-deploykey, url?, branch? }` or `{ type: image, image }`. Supply the repository URL or image address. The platform-generated deploy key never appears in the declaration. Native GitHub/GitLab repository pickers are pending |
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

### `grants[i]`

| Field | Required | Meaning |
| --- | --- | --- |
| `code` | yes | Colon-separated capability code (for example `auth:introspect` or `shell-config:read`); hyphens within a segment are allowed |
| `reason` | yes | Non-empty statement of purpose — the basis for integration approval; without it the whole declaration is rejected |

## Declaration diff and integration re-approval

The gate tracks approval per application and environment. New grant codes and new domains after
the first deployment enter pending approval. Changes to build, `env` or `volumes` alone do not
reopen approval.

- Removing a grant takes effect on the next deployment after explicit confirmation. A domain
  removal takes effect on deployment.
- The first healthy deployment waits for integration approval before the Gateway and platform
  grants are enabled. On an already approved app, pending additions do not disable existing
  grants. Changing a grant's `reason` also requests re-approval.
- Approvers review the manifest snapshot for a specific healthy deployment. Editing the registered
  manifest does not change that snapshot. A decision for a superseded deployment is rejected.
