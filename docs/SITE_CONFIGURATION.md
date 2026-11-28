# Shared site configuration

The Admin's `/site` page maintains a single site configuration that branding, SEO and languages
share. Viewing requires `platform:document:read`, saving requires `platform:document:write`.
Selecting media additionally requires file read permission, uploading requires file write
permission, and the public read needs no login.

| Area | Field | Purpose |
| --- | --- | --- |
| Branding | Public origin | Full HTTP(S) origin used for canonical URLs, share links and site indexing — no path, query or credentials |
| Branding | Logo | Shared by every language; either a registered public image or a valid public image URL |
| Branding | Name and description per language | Display name, homepage description and SEO defaults |
| SEO | Title and description per language | Search and share metadata; empty values fall back to that language's site name/description |
| SEO | Share image | One image shared by all languages |
| Languages | Default and enabled languages | Default site copy and languages available to content consumers |

In **Site Settings → Language**, enter a language tag such as `ar`, `ja-JP` or `sr-Latn`, then
select **Add language** and **Save all**. Content languages take effect without a rebuild or a
database migration. Tags are stored as canonical Unicode locale identifiers and accept up to
128 characters. Case and supported aliases identify the same language, so `SR-latn` and
`sr-Latn` count as one. Keep at least one language enabled and give the default language a name.
Disabling a language removes its site copy while retaining articles and dictionary entries.

When a non-default language has every name, description and SEO field blank, no empty copy is
created: the public side serves the default language and returns `copyMissing: true` together with
the actual `language`. As soon as any copy for that language exists, a name becomes mandatory.
Fallback is a whole-language fallback, never a per-field mix of languages. Requesting a language
that is not enabled returns `400` from the configuration API. Each application decides how to handle its own routes.

A failed save keeps your input. A stale edit baseline returns `409`: compare the current values,
explicitly adopt the server version, then adjust and resubmit — you cannot overwrite another
operator's change by saving blindly. After a successful save, use the server-normalized values.
The Admin interface language is independent of the site content language: changing the site
default does not change the language operators work in.

### Disabling a language

Before saving, the form shows the current published article count, the languages affected and
the site copy that will be removed. The confirmation is valid only for the same operator, the
current configuration revision, the candidate and that impact, and it expires after 15 minutes. If
the impact changes after the preview — publishing content, for example — the submit is rejected and
you must preview again. Articles and dictionary entries are not deleted; public article queries for that language no longer return those articles. Re-enabling makes the
retained articles available to consumers again, but the removed site copy has to be filled in again. Closing and
reopening the language toggle before saving keeps the copy you just edited in the form.

## API and SDK

Edit homepage headlines, links and images under **Site settings → Homepage copy**. A value
can be entered directly or selected from published metadata. The default site reads the resolved
homepage fields in one `content.dynamic` request for the current content language.

- **Core management side:** `GET /api/site` returns `{config, revision}`, where `config` holds
  per-language `copy`. Saving is `PUT /api/site` with `{config, expectedRevision, confirmation?}`.
  `expectedRevision` must come from the read you edited from, and is explicitly `0` when the
  resource has never been saved — it cannot be omitted or backfilled with the latest value at
  submit time.
- **Language impact:** `POST /api/site/language-impact/preview` takes `{config, expectedRevision}`
  and answers with `impact`, a candidate/impact summary and a purpose-bound `confirmation`. When
  the impact needs confirmation, submit the same candidate, baseline and credential to the `PUT`;
  ordinary branding and SEO edits need no extra confirmation. The credential never substitutes for
  the current write permission.
- **Core public side:** `GET /api/public/site?language=en-US` returns a single-language display
  configuration; omitting `language` uses the site default.
- **Admin BFF:** the same-origin BFF exposes the same management read/write and language-impact
  preview paths over the HttpOnly administrator session. Public endpoints and the SiteSDK keep the
  single-language display shape, without a management wrapper or revision numbers.
- **Client SDK:** [client-sdk](../packages/client-sdk/README.md) `client.site.getConfig(language?)`
  returns a contract-validated configuration and throws when the interface fails.

```ts
const site = await client.site.getConfig('en-US');
const title = site.seo.title || site.name;
// site.language is the language actually served; site.copyMissing reports the fallback.
```

SSR must configure the SDK with an absolute API base URL; browsers can use the application's
same-origin `/api` proxy. The SDK only merges identical in-flight requests and never caches a
completed site result. Portal pages read the current configuration: content entries without a
language prefix redirect with `307`/`no-store` to the current default language, and only fall back
to the last successful language when the configuration service itself fails.

The Portal header and footer render from the SSR configuration on first paint. When the browser
switches language it re-reads that language's site name and logo through the same-origin SDK, and
menus, login copy and content links follow the URL without a full page reload. A missing
translation for the site name may fall back, but it never changes the enabled page language, and a
late response from the previous language cannot override the current choice during a fast switch.
Saving dictionary entries in the Admin does not push to already-open applications — see the
[translations guide](TRANSLATIONS.md) for refresh rules.

## Related

- Demo-site navigation, homepage feature entries and footer are maintained by the application.
  Personalization goes through a separate content contract and SDK; the shared site configuration
  does not orchestrate pages.
- Image access and reference-based deletion: [Media](MEDIA.md).
- Real domains, HTTPS and container deployment: [Self-hosting](SELF_HOSTING.md).
