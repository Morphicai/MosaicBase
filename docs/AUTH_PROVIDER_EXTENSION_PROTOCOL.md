# Provider extension protocol

## Responsibilities and current entry points

A plugin owns provider connection fields, scope, checks, method descriptions and authentication
execution. The platform owns permissions, credential isolation, admission, publication, account
ownership and the business session. Managing OAuth upstream is not a prerequisite for ordinary
onboarding; a provider that has management capability may add it through the guarded settings
interface — Better Auth does exactly that.

Contract sources (these are the live interfaces; no legacy "interaction" protocol is in use):

- [Inspection](../packages/auth-provider-contract/src/inspection.ts)
- [Driver and identity results](../packages/auth-provider-contract/src/index.ts)
- [Deployment registration](../packages/auth-provider-contract/src/extension.ts)
- [Admin components](AUTH_PROVIDER_ADMIN_COMPONENTS.md)

## Server-side interfaces

| Interface / hook | Input and output | Ownership |
| --- | --- | --- |
| Config adapter | Manifest, field validation, normalised `publicConfig` / secret references | Provider fields and connection scope |
| `inspect(context)` | `ProviderInspection`: scope, status, observed time/version, coverage, methods, issues/actions | Bounded observation — it never claims a real sign-in passed |
| `describeMethod(context, methodKey)` | Internal `driverKey` / `methodKind` / `mode` / `publicConfig`, or `null` | Execution support; the platform never derives it from a provider name |
| `checkRuntime(connection)` | `passed` / `needs_setup` / `unknown` plus a reason | The current execution configuration check |
| `describePublicMethod(connection, context)` | A safe public method, or `null` | Presentation and interaction description for the API/SDK |
| `Driver.begin` | `redirect` / `form` / `custom-ui`, transaction state and public description | Start of provider authentication |
| `Driver.complete` / `Driver.invoke` | Server-side verified identity, or a safe next form/data/challenge | Ordinary completion or a provider-owned action |
| Identity-proof and account-security hooks | A deployed driver verifies extra evidence and may read the current account-security state | A self-declared catalog can never widen trust |
| Optional settings | A safe summary, an expected revision, fixed-source setting operations | No plugin is required to expose a management API |

A driver must provide `begin` plus either `complete` or `invoke`. An `action-form` / `custom-ui`
driver may implement `invoke` only — it must not add a fake `complete` to satisfy older
documentation. Exact signatures follow the exported types.

## Catalog and public description

`methodKey` is unique within one provider instance; the platform mints a stable `connectionKey`
on import. The inspection catalog and the project's public catalog stay separate: the former
carries observed facts, the latter only the paths published and executable for that Realm.

```ts
interface ProviderPublicMethod {
  kind: string;
  slug: string;
  name: string;
  icon: string;
  logo?: { url: string; darkUrl?: string };
  mode: 'form' | 'redirect' | 'custom-ui';
  ui?: { componentKey: string };
  form?: AuthFormSchema;
  challenge?: AuthChallengeSchema;
  credentialRequest?: NativeCredentialRequestDescriptor;
}
```

The platform adds `connectionKey`, project name and ordering. `kind` / `slug` / `name` / `icon`
exist for selection and presentation — they are not identity proof. Internal `driverKey`s, provider
tokens, passwords and private state never enter a public catalog. The native `credentialRequest`
is its own password-policy descriptor; it is not a fourth mode.

An `Inspection` must report `scope`, `connectionStatus`, `observedAt` / `validUntil`,
`configRevision`, `coverage`, `methods` and `issues` / `actions`. Whether an entry is `listed` is
decided by the plugin — an entry missing from a partial catalog does not mean it was turned off.
A claim of executability still has to survive the deployed registry/allowlist check.

## On-demand inspection and publication

- `GET` inspection reuses a valid snapshot; the first call or an expired one runs a bounded
  check, and `POST …/inspect` forces a re-check.
- Capability readiness, local licensing, execution configuration and project publication are four
  separate decisions. A real trial sign-in is optional development verification.
- Explicit, scope-matching disable evidence blocks new sign-ins. A network or management-API
  failure proves nothing about the upstream and never stops an independently valid runtime on its
  own.
- Names and observation times do not change the execution fingerprint, and a source's scope cannot
  be re-interpreted on top of an existing identity. A change to execution or trust configuration
  invalidates in-flight transactions.
- Supabase consumes an existing project URL and public key — its public settings only describe
  switches. Auth0/OIDC Discovery and JWKS only describe protocol capability. Missing provider
  configuration is filled in through the plugin's official entry point.

## Authentication and security hand-off

The platform fixes Realm, Domain, Connection, config version, `state` / `nonce` and the rest of
the context. The driver verifies the provider's protocol and this method's behaviour; additional
contact proof must satisfy deployment capability and Domain policy. RCAM resolves ownership from
stable subjects, anchors and formal aliases — and only the platform issues a business session.

Custom components and form actions use `invoke` / `finish`: the component returns only a
completion ticket, the SDK keeps the transaction owner private, and the backend consumes the
ticket and re-verifies the source. Success is always confirmed by reading the platform session —
see [Three login modes](AUTH_LOGIN_MODES_DESIGN.md).

Sources with account-security capability check the current version when issuing, verifying and
refreshing; a source without that capability can never pretend it has observed every upstream
revocation. Catalogs and front-end components cannot change a user or a platform session by
themselves.

## Registration and component extension

Only deployment-allowed code is loaded, through a fixed runtime protocol and the corresponding
conformance suite. Nothing is downloaded from the database — no remote JS, no uncontrolled
address. Config/Inspection, Runtime and optional management capability compose freely, and no
plugin is forced to implement management OAuth it does not use.

Core can select Node Module-Federation extensions at startup through `MOSAIC_AUTH_PROVIDER_MF`,
a JSON array:

```json
[{"providerKind":"company-auth","driverKey":"company-auth","entry":"https://internal.example.test/company-auth/mf-manifest.json","expose":"./provider"}]
```

The value is supplied by the deployer and takes effect after a restart. It is never chosen by a
Connection, by ordinary MF configuration or by a browser request; when unset, no extension loads.
`entry` must be a credential-free HTTP(S) URL with no query or fragment, at most 16 selections
are allowed, and duplicate, mismatched or incomplete exports fail startup. Each export provides
`createProviderExtension()` returning `{ extension, fixture }`. That entry point wires exactly one
runtime driver matching the deployment selection plus its complete Config/Inspection adapter — no
extra drivers, no management or probe capability, and no replacement of a built-in driver of the
same name.

`fixture` feeds the existing `runProviderConformanceSuite` and must include success, expiry and
replay scenarios. Running the same suite at startup precedes registering the runtime and the
configuration adapter, with timeouts on both the factory and the suite. This is a deployment-code
integrity check: it proves nothing about arbitrary third-party code being safe or about a real
upstream being available, and developers still owe an independent acceptance pass.
`Driver.complete` receives the platform-validated and expanded form fields (not the raw HTTP
`values` envelope), and the returned identity still travels through the current transaction,
catalog admission, stable `userId` and session issuance/revocation. The running SDK never
downloads authentication code from a URL on a Connection.

Admin panels are loaded from deployment metadata such as `admin.panelKey` plus a local registry;
notifications only trigger a fixed-source server-side re-read. The login `custom-ui` registry is a
separate thing — it does not mix with admin panels or provider management authorization. See
[Admin components](AUTH_PROVIDER_ADMIN_COMPONENTS.md) and
[Three login modes](AUTH_LOGIN_MODES_DESIGN.md).

## Structured onboarding fields and translations

Mosaic's console form fields come from the
[onboarding contract](../packages/auth-provider-contract/src/onboarding.ts). A plugin may declare
`i18n[locale]` on its manifest, its fields and its own settings method descriptions, with the
applicable `displayName`, `name`, `label` and `help`. The parent UI only picks descriptive text —
it never replaces field keys, types, required/readonly rules or runtime configuration from a
translation, and a missing locale falls back to the plugin's own default text. Built-in
onboarding plugins and the Better Auth management descriptions ship Chinese and English. Names
entered by administrators — source name, project name, public button name — always keep their
original value.
