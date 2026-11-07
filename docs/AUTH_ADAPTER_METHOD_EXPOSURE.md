# Provider catalog versus project login exposure

## Two different directories

The **provider method catalog** comes from the adapter and records the observed methods, their
scope, configuration and execution support. A project's **`public-config`** lists the published
paths a given Realm can actually invoke. They must never be merged into a single list.

- A plugin uses `listed` to decide default presentation. Supabase shows the methods that are
  enabled and the paths that are already saved; unconfigured items are guided through the
  provider's official console.
- A catalog entry without deployed execution support cannot be published. Partial observation, a
  network failure or an unknown state never proves that the upstream turned something off.
- The platform never derives capability from a brand name such as Google, and it never exposes an
  internal `driverKey` to the SDK or UI.

## Identifiers and presentation

| Field | Meaning |
| --- | --- |
| `methodKey` | Catalog key inside one provider instance |
| `connectionKey` | The platform's stable execution path; this is what the SDK calls exactly |
| `slug` | Cross-provider login brand/method used for presentation only — it is not a proof |
| `name` / `icon` / `logo` | Adapter-supplied name, local icon key and an optional safe image |
| `mode` | `form` / `redirect` / `custom-ui`; it selects the interaction tool and carries no provider name |

One `google` slug can back several distinct `connectionKey` values, each enabled, ordered and
published independently. A binding may override the display name and ordering; it can never
re-interpret the identity source or send credentials down a different path. There is no fallback
when the SDK cannot reach a method.

## Publication and management

Publication management maintains Realm bindings and fixes which paths enter a project's API and
SDK. Configuration checks and deployment-time execution admission are prerequisites; a trial
sign-in is optional development verification. Newly discovered methods are never published
automatically, and publishing to several projects does not duplicate provider configuration.

The project list, the source-publication summary and the client directory all read the same
platform binding facts. While a method is published the UI shows the project count and names, and
the primary action is to manage publications — saving presentation data never re-creates or
re-enables a binding, and unchanged content is not re-submitted.

Pausing never deletes the publication relationship. Unpublishing stops new sign-ins for that
project and keeps existing sessions; "stop and end sessions" is a separate, explicit revocation
action. Deleting a source requires confirmation that no real identity, account or session depends
on it.

Input-based methods are implemented by the existing `FormSchema` and the three-mode protocol;
Supabase email/password and phone OTP already have drivers, and the anonymous runtime is not
implemented. Interaction and components are covered in
[Three login modes](AUTH_LOGIN_MODES_DESIGN.md) and
[Auth UI presentation](AUTH_UI_PRESENTATION.md); the admin-side walkthrough is in the
[account directory examples](AUTH_REALM_DOMAIN_EXAMPLES.md).
