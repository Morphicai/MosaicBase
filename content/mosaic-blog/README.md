# Mosaic Base editorial content

This optional bilingual collection explains the product, publishing pipeline and existing independent application reference. It is not imported by Setup, migrations or a fresh installation.

- `articles.mjs` owns three pairs of article drafts, summaries, public links and diagram references.
- `build-diagrams.mjs` renders editable SVGs and PNGs for six localized diagrams and six covers. The existing brand geometry stays unchanged.
- `diagrams/` contains the generated source/export pairs. Body diagrams link to the full-size public image.

From the repository root:

```sh
node content/mosaic-blog/build-diagrams.mjs
node scripts/mosaic-blog.mjs inventory
node scripts/mosaic-blog.mjs draft
node scripts/mosaic-blog.mjs preview
node scripts/mosaic-blog.mjs publish
```

The local editorial delivery tool requires the configured Harness daemon and an already signed-in Administration tab at `http://localhost:8090`. It uses that tab's normal BFF requests, never reads account credentials, and does not reset an account. `draft` creates/updates only the collection's exact slug/language/translation-group identities and reuses images by hashed filename and size. It stages image files temporarily in Administration's public directory, uploads them through the normal media API, then removes only its staging directory. Binary data is not sent through browser command expressions.

If browser commands time out, refresh the Administration tab and verify `inventory` before retrying writes; a transport timeout does not establish whether a mutation completed. A connected tab listing alone does not prove control commands are responsive.

`preview` checks all six authorized drafts and image loading at desktop and narrow widths. Signed URLs stay in process memory and are omitted from reports. `publish` checks the prepared article identity, publishes the collection, then archives only exact source-confirmed old demo entries. Unrelated content is preserved. Public delivery and source-byte verification are separate acceptance checks. Running this tool is an editorial mutation and should target only an authorized local site.

The retirement list is limited to the bilingual `welcome-to-morphix` [seed definition](../../packages/optimus-api/src/shared/database/seed-definitions.ts), `m2-editor-loop` from the [editor acceptance](../../openspec/changes/archive/2026-10-09-public-build-m2-article-editor/verification.md), and `docker-clean-install-1` from the [installation acceptance](../../openspec/changes/archive/2026-10-09-public-build-t02-docker-install/verification.md). It archives, rather than deletes, articles and leaves the old categories/media in place.

```sh
node scripts/mosaic-blog-acceptance.mjs draft  # before publication: no anonymous draft access
node scripts/mosaic-blog-acceptance.mjs        # after publication: SDK, HTML, exact image bytes and UI
```

Current package/protocol names retain `@mosaic-base/*`. Complete Zone user workflows and external package/application deployment are separate work; these articles describe their current reference boundaries.
