# `mosaic.app.yaml` — deployment manifest contract

`mosaic.app.yaml` at the root of an application repository is the in-repo deployment contract
shared by humans, code agents and the control plane. It declares deployment parameters, domain
governance and integration re-approval. The declaration deployed is the one stored with the
commit — traceable and diffable. It does not hold runtime configuration values, does not store
secrets and is not CI configuration.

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
| `domains` | yes | Environment → domain map. One domain or an array of domains per environment; environment names and domains are strictly validated. Deployment exposes: only approved domain declarations are sent to the provider — an unapproved change is never sent |
| `services` | yes | Service array. **The MVP validates exactly 1 element**; two or more are rejected with "single service only" |
| `env` | no | Variable name → entry map; the four `env` kinds are below |
| `grants` | no | Array of requested platform capabilities; every entry needs a non-empty `reason` |

Unknown fields are always rejected — the validation is strict because the file is untrusted input.

### `services[i]`

| Field | Required | Meaning |
| --- | --- | --- |
| `key` | yes | Service identifier slug |
| `source` | yes | Origin: `{ type: git, url?, branch? }`, `{ type: git-deploykey, url?, branch? }` or `{ type: image, image }`. After a GitHub/GitLab integration you pick a repository and the URL is generated; for the generic form paste a git URL or an image address. The deploy key is generated and issued by the platform and never appears in the declaration |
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
by strict validation. MVP secret rotation semantics: changing a value triggers a redeploy of the
referencing application.

### `grants[i]`

| Field | Required | Meaning |
| --- | --- | --- |
| `code` | yes | Colon-separated capability code (for example `auth:introspect`) |
| `reason` | yes | Non-empty statement of purpose — the basis for integration approval; without it the whole declaration is rejected |

## Declaration diff and integration re-approval

The control plane computes a declaration diff between adjacent deployments. **Only changes to
`grants` or `domains`** put the application × environment back into pending approval; changes to
build, `env`, `volumes` and other fields do not.

- A grant's identity is the full `(code, reason)` text. Editing the purpose statement counts as a
  declaration change (fail-closed: the approval basis changed, so a human looks again).
- Domains are compared as the full set of `environment:domain` pairs; additions and removals both
  trigger.
- While pending: adding a grant means the new part has no effect until approved while already
  approved grants keep working; removing a grant takes effect with the next deployment, behind an
  explicit confirmation.
