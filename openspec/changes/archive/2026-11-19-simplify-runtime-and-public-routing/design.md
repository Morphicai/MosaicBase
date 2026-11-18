## Context

The current Compose stack does not start either retired service. The Core process still knows both names, and its fallback proxy routes unmatched traffic to legacy Admin. The bundled site prefixes links and redirects content paths before their language is selected. Portal and Gateway already have a shared Zone matcher.

## Goals / Non-Goals

Retire both services and serve a language-neutral default site. Keep explicit application routes and content translations. Deliver an OKF bundle from current docs; neither locale preference negotiation nor MCP is in scope.

## Decisions

- Remove retired registrations on upgrade and from the seed path; preserve operator history. Remove the old fallback without changing Gateway dispatch.
- Render the bundled home at `/` using site configuration. Use only concrete registered paths in default navigation and sitemap. A parameterized route remains routable, but the default shell cannot guess values for its parameters.
- Keep OKF as a checked-in static bundle. Keep its sources traceable and keep credentials and instance details out of it.

## Risks / Trade-offs

The old locale-prefixed home is no longer a platform page. Applications that expose localized routes own their locale and links. Agent and admin functionality must not rely on abandoned fixtures or sessions.
