# Articles: editing, publishing and preview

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
is rejected. When the version has been pruned, Core returns `410` and the reference site asks for
a new link — it never falls back to the current draft. Preview pages are served with
`no-store`/`noindex`. The old article-ID-only preview format is no longer accepted.

## Related

- Scheduling endpoints exist (`PUT /article/:id/schedule`, `GET /article/scheduled/pending`);
  treat them as an API surface, not as a promise that end-to-end scheduled publishing is
  delivered.
- Default production composition and deployment boundaries: [Self-hosting](SELF_HOSTING.md).
