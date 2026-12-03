## Context

A managed deployment owns its service URL, capability grants and approval state. Portal discovers page entries separately through the Zone directory.

## Decisions

- Use one Coolify container and a separate Zone entry for `/:locale/blog/*`. Its page target references the deploy-managed service by key, so Gateway uses that row's current URL and refuses disabled targets.
- Use the managed identity to request the application's Shell bootstrap with the approved `shell-config:read` grant. Only the Node articles capability is used to read the dedicated CMS category. Editors create and publish in Mosaic Admin. The blog has no duplicate content store or write endpoint.
- Accept hyphens within deployment manifest grant segments so the existing Shell grant can pass through approval. Wildcards and empty segments remain invalid.
- Require a verified page Gateway context on HTML routes; the raw provider exposes only a liveness check. Render server-side and sanitize authored HTML before embedding it in a same-origin page.
- Build and lock a standalone release with the official local developer-kit tarballs. Keep live credentials and generated release files outside the platform repository.
