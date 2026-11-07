# Media: upload, access and content usage

The Admin's `/media` page drives Core's file API. A successful upload means the bytes are written
to the selected storage and the metadata is registered in the database — the list is never a
browser-side placeholder.

## Default storage

When an empty instance does not set `STORAGE_PROVIDER`, it bootstraps a local connection rooted at
`STORAGE_DATA_DIR`, falling back to `data/media` under Core's working directory. After bootstrap
the database connection and policy are authoritative. The platform `fileKey` is the stable access
identity; the real object key, connection, and original/thumbnail locations are registered
separately — never compose a disk path from a platform key.

Thumbnails are JPEGs derived before the object is written: 200×200 by default, each side 1–4096
pixels, quality 1–100. Real cloud authorization is a separate acceptance concern.

Persist the database and the file directory together: swapping either one does not migrate existing
media. An invalid provider configuration fails explicitly instead of silently switching backends.
Remote storage settings are in [Storage](STORAGE.md), Docker volumes in [Self-hosting](SELF_HOSTING.md),
and the retained-volume rebuild scope for Local and RustFS in the
[main requirements status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese). Real cloud
accounts and full backup/restore are verified separately.

## Visibility and operations

| Operation | Current rules |
| --- | --- |
| Upload | Requires file write permission. Private by default, public only when explicitly chosen. 10 MB per file, checked against the file's real signature rather than the client-supplied type; executable SVG, HTML and script uploads are rejected. Each operation carries a UUID `uploadId`, reused on explicit retry. Failures and in-flight cleanup never report success; files already written in the same batch are kept |
| Public images | PNG, JPEG, GIF and WebP only. Anonymous readers fetch registered public originals and thumbnails from `/api/proxy/file/{fileKey}` |
| Private files | The Admin reads `/api/media/{id}/content`, forwarded by the HttpOnly session to Core's `/api/files/{id}/content`; requires file read permission and ownership; responses are `private, no-store` |
| Copy / open | Public media copies the public URL. Private media copies its registered ID-based URL; copying never makes a file public |
| Preview | Images are really decoded; audio and video use the browser's native players, with open/download offered when the codec is unsupported. PDFs and other files offer open/download |
| Content picking | Only public images can be selected; the original file name is kept and alt text is editable. Private and non-image resources cannot be inserted as public article images |
| Delete | Requires file write permission and confirmation of the file name. Referenced by an existing content version or site configuration → conflict. Deletion first registers the status and object list; partial failures keep pending records, which are cleared only after everything is confirmed |

The anonymous proxy never exposes a private original or thumbnail merely because someone learned
the object key. Another operator may see the media list but cannot read another owner's private
files.

The list shows the connection name and file status; only resources that are ready and reachable on
the current connection offer preview, copy and selection. The article and site image pickers upload
as public by default and declare their purpose (`article-image` or `site-brand`), which the Admin
checks against the caller's actual permissions. Private thumbnails always use the authenticated
entry — they are never flipped to public to make a preview easier.

After a failed upload, an explicit retry reuses the same `uploadId`; starting a genuinely new
upload means selecting the file again. Media pending deletion neither disappears nor reports
success — the Storage page shows the reason and the retry action. Recovery is paused while a
connection is disabled, and upstream results with an unknown outcome must be checked and handled
explicitly.

## Public site and SDK usage

Published media is consumed through an article's `content` and `coverImages`. The article SDK
returns real public URLs; applications resolve relative addresses against their own API origin,
and the Portal already provides a same-origin file proxy. Authorized previews and draft content
follow the article API's separate permission boundaries.

```ts
const article = await client.article.getBySlug('hello', 'en-US');
const cover = article?.coverImages[0];
const imageUrl = cover ? new URL(cover, apiOrigin).toString() : undefined;
```

See the [client-sdk](../packages/client-sdk/README.md) README for SDK usage. Admin upload and
management write endpoints are not part of the anonymous customer-facing SDK, and the Portal's
generic API proxy forwards requests as binary bytes so multipart images are never re-encoded as
text.

Local originals and thumbnails are real files: do not treat a public URL as a disk path, and never
put a private authenticated URL into a public article. Standalone applications use
[platform-client](../packages/platform-client/README.md) `uploadFile` and `downloadFile` for
private media a user delegates; the server fixes the `client-media` purpose and checks ownership
against the session's user, identity class and realm.

## Chunked staging in the retained console

The legacy React console chunks uploads over the `/ws` namespace. The handshake carries the
current administrator's Bearer credential in `auth.token` — never in the URL. The connection and
every `file/upload` and `file/merge` message re-check identity and `platform:file:write`, so
password change or reset, deactivation and permission removal all apply to open connections.

Resume uses `GET /api/files/checkFileExisting` with the same write permission and the fields
`name`, `hash`, `size`, `total` and `chunkSize`. The index it returns contains only the current
administrator's own uploads; another user's chunks are never read or merged. Hashes are lowercase
MD5/SHA256 hex, at most 10 MiB per chunk, 1 GiB total and 1024 chunks. Name, index, byte count and
description must match; an identical chunk may be retried, conflicting content never overwrites the
original bytes.

The staging directory is `MOSAIC_CHUNK_UPLOAD_DIR`, defaulting to `STORAGE_DATA_DIR/.chunks`, or
`data/.chunks` under Core's working directory when no media root is configured. It stays private
and isolated per administrator. A merged result is still private staging: it creates no media
record and no public URL. The current Admin's 10 MB standard uploads and all article consumption
keep using the file API above. Legacy unowned staging is neither backfilled nor cleaned up
automatically.
