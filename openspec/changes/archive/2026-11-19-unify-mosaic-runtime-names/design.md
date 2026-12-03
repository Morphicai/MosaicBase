## Decisions

- Keep Compose DNS names and published ports stable. Move source directories to `packages/core`, `packages/portal`, and `packages/cli`; npm names already use `@mosaic-base`.
- Use `MOSAIC_API_URL` consistently for the Core API, `MOSAIC_PORTAL_BASE_URL` for the Portal upstream, and `MOSAIC_INTERNAL_CALL_SECRET` for internal requests. Producers and consumers move together.
- Use new application IDs, DB filenames and signing identifiers for the fresh-install contract. Keep migration history and existing data volumes intact as records; neither participates in acceptance as previously initialized state.
