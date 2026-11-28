# Content management: models, editing and publishing

Mosaic Core uses Payload to store content in the content PostgreSQL database. The Admin,
public SDKs and application APIs use Mosaic's own permissions and contracts.

| Workspace | How it works |
| --- | --- |
| Built-in content | Articles, categories, site presentation and translation entries have dedicated editors. Their four models accept optional extensions through **Content models**. Articles publish by language. Forms keep their own definition and submission workflow. |
| Site-defined content | A business developer defines a single record or list in **Content models**, visually or in JSON. An administrator enables the definition, chooses its public fields and grants model access. Operators fill the generated form from **Content management**. Visible public records take effect on save and use the same [Browser and Node SDK](SDK.md#site-defined-content). |
| Application-owned content | A registered application can propose models and read or write its own records through the [application content API](THIRD_PARTY_ONBOARDING.md#application-owned-content). An administrator enables the model and grants the service its actions. The application backend checks its users and business rules; Core enforces ownership and validates the schema and revisions. |
| Metadata | Operators maintain and publish reusable typed values in **Content management → Metadata**. Supported fields can reference these values, and applications can also read the values directly. |

Site and application models support text, multiline text, links, numbers, booleans, dates,
select options and media. Supported fields can be shared or translated per language. Model keys
starting with `_` are reserved for built-in models. An authorized model remains available in the
content directory even if its menu is hidden from the sidebar. Generic record relationships,
custom rich-text fields, code-based Payload extensions and a separate draft/publication workflow
for arbitrary models are outside the delivered model workflow.

## Article workflow

Managing articles in the Admin requires `platform:content:read` and `platform:content:write`.
Anonymous sites read published content through the [business SDK](SDK.md). Saving a draft never
changes the public version. Categories and enabled languages come from the current platform
configuration; media follows the access and reference rules in [Storage](STORAGE.md).

Paths below are relative to Core's `/api`. The Admin's same-origin BFF exposes the same operations
under `/api/articles` with the same field requirements — a caller must not let the BFF read the
latest revision on its behalf and then force a submit.

## Editing commands

| Operation | Endpoint | Required control fields |
| --- | --- | --- |
| Create a draft | `POST /article` | UUID v4 `commandId`, plus body, title and category |
| Create a draft translation in another language | `POST /article/:id/translations` | `commandId`, `sourceVersionId`, target `language`; the source stays untouched |
| Save a new snapshot | `PUT /article/:id` | `commandId`, `expectedRevision`, changed fields |
| Confirm and publish a snapshot | `POST /article/:id/publish` | `commandId`, `expectedRevision`, `versionId` |
| Unpublish / delete / restore | `POST /article/:id/archive`, `DELETE /article/:id`, `POST /article/:id/restore` | `commandId`, `expectedRevision` |
| Permanently delete an unpublished article | `DELETE /article/:id/permanent` | `commandId`, `expectedRevision` |
| Set or clear a scheduled time | `PUT /article/:id/schedule` | `commandId`, `expectedRevision`, an explicit `scheduledAt`; pass `null` to cancel |
| Reopen historical content as a new draft | `POST /article/:id/version/:versionId/revert` | `commandId`, `expectedRevision` |
| Remove unreferenced history | `DELETE /article/:id/version/:versionId` or `DELETE /article/:id/version/drafts/bulk` | `commandId`, `expectedRevision` |

Version listings, reads and comparisons stay available on `GET /article/:id/version` and its
sub-resources. The old create-version, `PATCH` and `set-current` endpoints are gone.

## Revisions and conflicts

An article read returns `editRevision`, `currentVersionId` and `publishedVersionId`. Keep the
revision from the moment editing started; after a successful save, adopt the new revision and
`versionId` from the response, and publish that version explicitly. Publishing accepts only the
current revision and a snapshot confirmed in this session — if someone else saved in between, the
request fails with `409 CONTENT_REVISION_CONFLICT` instead of publishing their draft. Missing or
malformed control fields return `400`.

Every write returns an acknowledgement:
`id/versionId/editRevision/publishedVersionId/language/translationGroup/status/available`.
Body snapshots are append-only, so restoring history creates a new version rather than rewriting
one.

## Metadata references

Type `{{` in a text field or rich text to open the floating search. Type a field name or
key, use the arrow keys to select a result, and press Enter. Selecting a result replaces
the two opening braces with the reference. Escape closes the menu and keeps the braces as text.

Hover over or focus a supported field to reveal its **Choose metadata** icon. The menu
supports cursor insertion, dragging to an exact position, and referencing an entire field.
References follow the content language by default. Select a fixed language in the picker
when needed.

The editor shows the resolved value at the insertion point. Hover over it or focus its
controls to change the source or remove that reference. You can add several references in
one passage and move or undo them in the editor.
**Article preview** resolves the current title, summary, covers and body together using the
article language and published source values.

### What is saved

The source and the content that uses it each have their own versions in the content PostgreSQL
database. Under **Metadata**, saving a group definition or its values creates an immutable
version in `mosaic_metadata_versions`. A version contains the field definitions, shared values
and translations keyed by language. `mosaic_metadata` keeps the stable group address, revision,
draft version and published version. Publishing the source moves its published pointer.

The article editor shows a resolved value, while its save request carries the authored
reference. The source address consists of scope, group key and field key, with an optional
fixed language. A reference follows the source's published pointer on subsequent public reads.

| Placement | What the article snapshot stores |
| --- | --- |
| Entire title or a cover slot | A `kind: "ref"` expression under the corresponding path in `metadataReferences` |
| Several references mixed with plain text | A `kind: "text"` expression with an ordered `parts` array of literal strings and references |
| Reference inside rich text | A `span` or `img` with a `data-mosaic-metadata` attribute in the body HTML |
| URL with referenced segments or parameters | A `kind: "url"` expression with its base URL, ordered path segments and named query parameters wherever the destination field supports links |

Typing `{{` opens the picker. Selecting a source creates one of the structured references
above. Braces left as literal text are stored and rendered as literal text.

**Save draft** sends the article input, command ID and editing revision through the Admin BFF.
Core validates the reference shape and preserves supported inline markers when cleaning the
HTML. Payload saves a new draft version of the `mosaic-articles` collection. Mosaic advances
`currentVersionId` in `mosaic-article-state`. **Publish** validates the selected draft and its
required references, writes the published snapshot and advances `publishedVersionId`.

The article management API accepts a `metadataReferences` object next to the direct values.
Use a supported field path such as `title`, `summary`, `content`, `coverImages`,
`coverImages.0`, or a supported SEO field. The whole cover list and individual image slots are
separate editing modes. Omit `metadataReferences` on a partial update to preserve the current
references. Send the complete replacement object to change them, or `{}` to clear all of them.
The management snapshot returns the object for editing.

```json
{
  "metadataReferences": {
    "title": { "kind": "ref", "scope": "shared", "group": "events.ai-workshop", "field": "name" },
    "summary": {
      "kind": "text",
      "parts": ["Capacity: ", { "kind": "ref", "scope": "shared", "group": "events.ai-workshop", "field": "capacity" }, " seats."]
    },
    "coverImages.0": { "kind": "ref", "scope": "shared", "group": "events.ai-workshop", "field": "poster" }
  }
}
```

The same capacity in a paragraph is stored in the article's `content` as HTML.

```html
<p>Capacity: <span data-mosaic-metadata="events.ai-workshop:capacity:text:follow">events.ai-workshop · capacity</span> seats.</p>
```

### Where references resolve

The shared Core entry point is [`MetadataService.resolveContentPlans`](../packages/core/src/system/metadata/metadata.service.ts).
`resolveContentValues` is its single-plan wrapper. Each content domain supplies the authored
values, the target field schema, the language and the audience. For articles,
[`articleReferencePlan`](../packages/core/src/system/article/article-field-references.ts)
supplies that input, and `projectArticleReferences` assembles the article response.

1. [`resolveReferencePlans`](../packages/core/src/system/metadata/content-reference-reader.ts)
   collects source addresses, reads their published versions in a batch and checks that the
   target audience may use each source. Localized fields use the requested language and fall
   back to the site default when the reference follows the content language. A fixed
   language requests that language only.
2. [`projectContentReferenceValue`](../packages/core/src/system/metadata/content-reference-values.ts)
   converts to the destination field's type, joins text fragments, encodes URL segments and
   parameters, and replaces structured rich-text markers with escaped text or vetted media.
   Core returns the resulting field values and tracks the source versions used.
3. [`ContentReferenceStore`](../packages/core/src/system/metadata/content-reference-store.ts)
   tracks the consumer's dependencies and maintains resolved values used by search or
   filtering. Publishing or withdrawing a source refreshes affected projections in the
   same transaction. A change that would break a required effective reference is rejected.
   A successful source publish can update the displayed value and search matches without
   creating another article version.

| Entry point | Article text and source values used |
| --- | --- |
| Editor and **Article preview** | The current form, including unsaved edits, and currently published source values. The Admin calls the Core resolver through `POST /api/content/metadata/references/preview`. |
| Public blog and SDK | The published article and currently published source values. Core sends the resolved fields and HTML to the renderer. |
| **Authorized preview** | A specific saved article version and the resolved metadata captured at issuance. Core stores that projection and the referenced version IDs in `mosaic_metadata_previews` and checks access when the preview is opened. |

For example, a published article with the summary above shows **Capacity: 50 seats.** while a
source draft contains `75`. Publishing that source draft updates the summary to **Capacity:
75 seats.** on the next fresh public read. An authorized preview issued at `50` keeps its
captured value during its validity period.

### Why references stop at the source

A reference points from a content field to a typed metadata field. Metadata stores final values;
it has no syntax for referring to another metadata field. For example, a numeric `capacity`
accepts `50` but rejects a reference object. A metadata text value such as
`{{events.ai-workshop.capacity}}` stays literal, and metadata rich text is cleaned of reference
markers. Core may walk the consumer's text fragments, lists or objects, but it stops looking up
references as soon as it reads the source value. This lets many fields depend on the same value
without allowing a cycle.

### References in other content models

Other built-in management APIs use the same reference shape. Custom models store authored
references directly in the record's shared or localized field values. Their active schema
determines the destination type and their model scope determines the audience.

| API | Where to write references |
| --- | --- |
| `/category` | `metadataReferences` for `name` or `description` |
| `/site` | `metadataReferences` for `logoUrl`, `seo.imageUrl`, or localized fields such as `copy.en-US.description` |
| `/system/content/promotions/:key/draft` | `content.metadataReferences` for `actionHref` or localized fields such as `translations.en-US.title` |
| `/form` | `metadataReferences` for `name`, `title`, `fields.<key>.label`, or `fields.<key>.placeholder`. Prefix a path with `translations.<language>.` to localize it. |

Form display references take effect after the form is published. Further source publication
updates its display while submissions still use the same form schema version.

### Reusing the Admin controls

- Use `ContentTextInput` for a standard text field or pass `rows` for a multiline field. Use
  `ContentReferenceField` around an existing typed control. Pass its field path, field schema,
  current language, and application/model keys when the field belongs to an application model.
- Use `RichContentReference` for rich text. It emits HTML with the inline reference markers
  alongside the optional whole-field reference. For a standalone source selector, use
  `MetadataPicker`.
- Use `useMetadataProjection` to resolve one or more preview fields in one Core read.
  Use `ResolvedRichText` for sanitized HTML returned by Core. Public applications get projected
  values through their regular content SDK. Use `content.entries.getMetadata` when an application
  needs to read a source directly.

## Translations

Creating a translation is one stable Core command: it copies the chosen snapshot, keeps the
translation group, and on a slug collision tries a language-suffixed slug. Translations are never
published automatically. If the source snapshot is later pruned or the source article is deleted,
an already-committed translation command still reads back its original acknowledgement; if the
target itself is gone the acknowledgement carries `available: false`. The BFF does not split the
request into a different create call and retry it.

## Failure and retry

Generate one UUID `commandId` per user intent. If the network fails or the response is lost, retry
the identical body with the same `commandId`. The server keeps a commit receipt for at least
24 hours, keyed by the current administrator and the command identity — never the body or any
credential. Reusing a `commandId` with a different body returns `409 CONTENT_COMMAND_CONFLICT`,
and no other administrator can read your receipt.

A receipt replays the original acknowledgement; it never substitutes the current draft for the
result. If the target was deleted or a version pruned afterwards, the replayed acknowledgement
carries `available: false` and a retry does not recreate the article. Past the receipt window a
create command is no longer guaranteed to be readable, while stale revisions on existing articles
are still rejected.

On a conflict, the Admin keeps your input and can show the current server version — the new
content and revision are adopted only when you explicitly choose it. If the first creation result
is unknown, the form locks so you can retry the original request instead of accidentally creating
a second article. SDK reads stay isolated from drafts.

## Authorized preview

An editor with read permission posts `articleId` and `versionId` to the Admin's
`POST /api/preview-link`. The BFF checks that the article and version exist and that the version belongs to the article (it
need not still be current), then issues a short-lived credential bound to `articleId`, `versionId`
and `language` with its own audience and expiry. The URL contains no administrator session. Save an
unsaved form first so the link points at the version actually stored.

A preview reads the snapshot captured when the credential was issued: later saves or publishes do
not change it. A bad signature, an expired credential, or use against another article or language
is rejected. When the version has been pruned, Core returns `410` and the default site asks for
a new link — it never falls back to the current draft. Preview pages are served with
`no-store`/`noindex`. The old article-ID-only preview format is no longer accepted.

## Related

- Scheduling endpoints exist (`PUT /article/:id/schedule`, `GET /article/scheduled/pending`);
  treat them as an API surface, not as a promise that end-to-end scheduled publishing is
  delivered.
- Default production composition and deployment boundaries: [Self-hosting](SELF_HOSTING.md).
- Verify published content from an existing app: [Internal delivery check](RELEASING.md#verify-internal-delivery-to-an-existing-app). It generates its consumer outside the checkout and tests the same SDK artifacts an independent app would install.
