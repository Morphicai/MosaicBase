# Handwritten Mosaic application declarations

These files illustrate the application-declaration OpenSpec change. Use a Core
and Portal built from that change to exercise discovery and approval.
The versioned [application schema](../../packages/app-runtime/schemas/application-v2.schema.json)
and [MF release schema](../../packages/app-runtime/schemas/mf-release-v1.schema.json)
are framework independent. No Mosaic dependencies are needed to serve the JSON.

- `site/` declares a single page. Serve its `.well-known/mosaic-manifest` as
  `application/json` from the registered discovery origin.
- A page forwards the matched URL as written by default. Set `basePath` to `/`
  to strip its leading static namespace, for example `/notes/mine` → `/mine`.
- `notes/` also references an immutable SDK release. In the release directory,
  place each target's Enhanced MF files under `browser/` or `node/`. Index each
  file with its lowercase SHA-256 digest; the target digest hashes the UTF-8
  JSON object of these hashes with keys in lexical order and no whitespace.
  The sample indexes a particular [Notes build](../mosaic-notes/build.mjs);
  regenerate the index for your own output and publish it at a new versioned
  path when the artifact changes. The examples contain metadata only.

The paths beginning with `/.well-known/mosaic-mf/` are for the registered
discovery origin. A running application must not expose private Node files
through a public route. Neither these files nor their locations grant access
to any service or activate an SDK.

Enter the internal origin under **Services → Connect application**.
Mosaic reads the stable `appKey` from the declaration. Review its entrances
and requested grants before granting access. For a publisher, allow MF
discovery in the application's details. In **MF capability registry**, a
verified candidate can be reviewed per target and then activated as one release.

To reproduce the handwritten and generated paths against two newly initialized
SQLite databases, build Core, Portal, the official MF packages and Notes, then run
`node scripts/application-declarations-acceptance.mjs`. It uses temporary service
ports and does not modify the experience installation.
