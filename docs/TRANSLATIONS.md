# Translation entries: management, API and SDK

The Admin's `/i18n` page maintains application copy by `namespace + key`. Viewing and exporting
require `platform:i18n:read`; creating, editing, deleting and the preview-then-confirm import
require `platform:i18n:write`. The Admin interface's own Chinese/English strings are maintained
separately, and AI translation is not available yet.

## Languages and fallback

- The editor lists the site's enabled languages and languages already used in the namespace. It
  also accepts manual language tags such as `ar`, `ja-JP` and `sr-Latn`. Imports and edits store
  canonical Unicode locale identifiers. Including two spellings of the same language, such as
  `iw` and `he`, in one entry returns a validation error.
- Public site UI keys seeded under `portal` use the requested locale, then the site default
  language, then English. Other `portal` keys may also use their `zh-CN` source text. Other namespaces
  use the requested locale and `zh-CN`. Blank values are skipped, and an omitted locale means
  `zh-CN`. Applications should pass their current language explicitly.
- Keys are case-sensitive and exact: `Title` and `title` are different keys, and legitimate names
  such as `constructor` can be exported and re-imported. Namespaces use lowercase slugs; keys do
  not repeat the `portal.` prefix.
- `I18nSDK.load()` returns a map, and `t()` returns the key string itself for a missing key. The
  application is responsible for built-in copy and for loading/failure feedback.

Setup seeds the public UI dictionary in English and Simplified Chinese, including the homepage,
content tools, login, callback feedback and profile. To add a site language,
enable it in Site Settings, then fill the corresponding locale on the entries in **Translations →
portal**. Default Site and the optional Content Zone read the same entries on their next request.
Manage category names and descriptions on the category record in **Article Categories**. The
directory, category page and article labels read those values for the visitor's locale.
The public `portal` dictionary includes the resolved language of each value so the site can
mark fallback text with its actual language for assistive technology.

To change the name of the built-in password method, open its publication settings for the target
project in **Project Login**. Use the default reference `portal / auth.signInPassword`, select a
different entry, or type a fixed label. In Default Site and Content Zone, select a language in the
site header before opening the login dialog. The dialog uses that language and has no separate
selector.

## Editing and conflicts

A namespace appears in the list only after its first entry is created. An edit starts from a read
that carries `id` and `rowRevision`; updates and deletes must submit the `expectedRevision` from
that read. A stale page gets `409` and keeps your input — compare the server's current value and
adopt it explicitly before switching your baseline. Independent edits to other keys never create a
false conflict on this key. Input is locked during submit and retryable after a failure.

Management paths are relative to Core's `/api/system/i18n`; the Admin's same-origin BFF uses
`/api/i18n`:

| Operation | Path and control fields |
| --- | --- |
| List and read one entry | `GET /entries?namespace=portal`, `GET /entries/:id` — reads return the entry revision, lists also return `namespaceRevision` |
| Create | `POST /entries` accepts only `namespace`, `key`, `translations` and `remark`; identifiers and revisions belong to the server |
| Update / delete | `PUT /entries/:id`, `DELETE /entries/:id` carry `expectedRevision`; the latest revision is never auto-filled at submit time |
| Missing translations and single-language fill | `GET /missing` returns `entryId`/`rowRevision`; `PUT /translation` carries `entryId`, `namespace`, `key`, `locale`, `text` and `expectedRevision`, and refuses to overwrite an existing translation |
| Export | `GET /export?namespace=portal` returns a portable file with no database IDs or revisions |

Single-language tools bind to the real `entryId`: after a same-named key is deleted and recreated,
the old identifier and revision cannot write into the new row. Revision metadata survives the
deletion of the last entry, while reading an empty namespace returns `404`.

On the PostgreSQL content runtime, select **Use metadata** in a language field to reuse a
published source. The edit and export payloads preserve the reference. The public endpoint
resolves the selected translation's reference, and returns a string under the normal fallback rule.
New HTTP requests see the published value. A client using the SDK's in-memory cache can call
`refresh(namespace, locale)` to read the current value.

## Preview before importing

Export and input files share one format:

```json
{"namespace":"portal","entries":{"blog.searchPlaceholder":{"translations":{"en-US":"Search articles...","fr-FR":"Rechercher des articles..."},"remark":"Blog search input"}}}
```

The Admin asks for `merge` or `replace` and previews the additions, replacements, clears and remark
changes per key and per language; nothing is written until you confirm. Input is limited to 1 MiB
or 5000 keys — split larger batches.

- `merge` fills only blank or missing translations and remarks, keeping existing values.
- `replace` replaces every translation and remark of the listed keys: languages the file does not
  keep are cleared, unlisted keys are untouched.
- Any actual change to the namespace after the preview, or a change of input or mode, requires a
  new preview. A failed batch validation or SQL write leaves no partial modification. After
  emptying a namespace you can re-preview with the original file to restore it.

The API follows the same two steps:

```ts
// managementCall is the host's authenticated management request; never the anonymous business SDK.
const input = { ...exportedFile, mode: 'replace' };
const preview = await managementCall('import/preview', 'POST', input);
const result = await managementCall('import', 'POST', {
  ...input,
  expectedNamespaceRevision: preview.expectedNamespaceRevision,
  previewDigest: preview.previewDigest,
  previewToken: preview.previewToken,
});
```

The confirmation credential is issued by the server, valid for 15 minutes, and bound to the
purpose, the current operator, the mode, the input, the baseline and the actual diff. Computing a
digest yourself or passing a browser-side count cannot bypass the preview, permissions are checked
again at confirmation time, and the credential is never written to logs. If the response to a
submit is lost, a repeat submission may report that the baseline changed — re-preview with the
same file to inspect what was already committed.

## Public consumption and refresh

`GET /api/i18n/portal?locale=en-US` is anonymous, rate-limited to 120 requests per minute per IP,
and returns `{code:200,data:{namespace,locale,messages}}`. An unknown namespace returns `404`, an
invalid locale or namespace `400`, and a breached rate limit `429`. The public shape carries no
management revisions.

Applications obtain the capability from their selected Module Federation module:

```ts
const reader = await shell.getSdk('i18n.messages');
const messages = await reader.load('portal', locale);
const hint = messages['blog.searchPlaceholder'] ?? 'Search articles…';
const latest = await reader.refresh('portal', locale);
// Use reader.clearCache() only when you intentionally drop every loaded scope.
```

When a public application follows the Portal preference, resolve the language through the separate
[`platform.locale` capability](SDK.md#public-language-preference) and pass its `getLocale()` result
to `load`, `t` or `refresh`. An application can instead explicitly use the article or route language.
Keep `en-US` enabled if English should also be available for localized business data. English is
the preference fallback when a browser language cannot be matched. Individual keys follow the
dictionary fallback rules above.

### Text references

Login method names and custom menu labels can contain direct text, metadata and translation
references. In Admin, open the reference menu or type `{{`, then choose a source. A translation
stores its namespace, key and fallback. A sentence can also bind a named parameter to a published
metadata field. The resolver tries the display language first, then the configured default language
and finally the stored fallback. Translation values render as plain text.

```ts
import type { TextReference } from '@mosaic-base/site-contract';

const label: TextReference = {
  kind: 'text',
  parts: [{
    kind: 'message',
    namespace: 'portal',
    key: 'auth.signInPassword',
    fallback: { text: 'Sign in with password', locale: 'en-US' },
  }],
};
const sdk = await shell.getSdk('i18n.messages');
const [resolved] = await sdk.resolveText([label], locale);
```

`loadExact(namespace, locale)` reads a single language with `resolvedLocales` and no source-language
fallback. `refreshExact(namespace, locale)` refreshes that cache entry. `resolveText(values, locale)`
resolves public text references in a single request. It reports the actual text language where
known and returns `null` for an unavailable value with no applicable fallback. The public endpoint
accepts up to 100 labels, each limited to 100 characters after resolution.

Independent React applications can import `TextReferenceInput` and `ResolvedTextView` from
`@mosaic-base/site-kit/reference-input` in the [Developer Kit](DEVELOPER_KIT.md). Pass a controlled
`{ text, reference }` value and a `renderPicker` adapter. The adapter supplies metadata and
translation choices from the application's authorized search and calls `insert(reference, 'insert')`
or `insert(reference, 'replace')`. Resolve a batch in SSR and pass each result as `preview`.
Re-resolve using the active locale on the client. Only the public runtime read needs to be available
on the public page.

Publish login method names per project in **Project login → Publish settings**.
New local-password publications default to `portal / auth.signInPassword`, seeded by Setup in
English and Simplified Chinese. An application can override the name with direct text or another
translation. Call `auth.getConfig(locale)` to read the resolved method name, and continue using
the Realm and `connectionKey` when starting or completing the login.

### API messages

`ssoRequired` is the first localized API error. Core checks the enabled site languages and uses
`mosaic_locale`, the weighted `Accept-Language` header, then English. An independent backend can
pass its current language as `Accept-Language`, including through the Auth SDK fetch transport's
`headers` option. When a selected language lacks a translation, `messageLocale` reports the
language of the fallback text.

The error keeps HTTP 403, `code: "ssoRequired"` and `data.bizCode: 200007`. `X-Request-ID`
matches `data.requestId`. Localized errors use `Cache-Control: private, no-store`, and the Auth SDK
uses the stable code for logic and the localized message for display.

For another Core business message, declare its code, local translations and permitted template
parameter names in `api-message.ts`. Pass display values explicitly selected by the handler in
the error payload's `messageParameters`. Core uses the shared text interpolator and omits those
inputs from the response body. Core bounds the language settings lookup to
200 ms and uses the built-in translations if the lookup fails. Unexpected server errors return a
generic message and keep their request ID. [Core API message definitions](../packages/core/src/shared/libs/log4js/api-message.ts)

The default cache is isolated per namespace/locale with a 60-second TTL and merges identical
in-flight reads; `cacheTtlMs` overrides it. `refresh(namespace, locale)` reloads only that scope,
bypassing both the stale cache and any stale in-flight reuse, and leaves other scopes alone. Older
calls may still receive their own snapshot but cannot overwrite a refreshed cache. Errors and
network failures throw; an empty result is never cached as a success.

The server creates a Shell per request or operation with an absolute API address and
`'i18n.messages': {cacheTtlMs: 0}`, disposing it at the end. The default site uses TTL 0 with
request-local memoization, so a new SSR request reads the current copy. An Admin save does not push
updates to every open application. See the [SDK guide](SDK.md) for assembly.

The [Mosaic official site](https://github.com/Morphicai/mosaic-site) owns the
`/docs/sdk/i18n?locale=en-US` example (use `zh-CN` for Chinese). When connected, the SSR
example uses the server SDK, and the client example calls the site's own public endpoint.
Without a platform connection, both label their local copy. For the platform default site's
implementation, see the [SSR reader](../packages/site-kit/src/lib/cms-text.ts) and the
[package README](../packages/client-sdk/README.md).
