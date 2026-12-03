## Why

The live CMS uses Core, Portal, and Mosaic Admin. Retired services still appear in its catalog, and the bundled site treats locale prefixes as platform-owned paths. External agents need a versioned, readable description of the product and its workflows.

## What Changes

- Retire the Agent Runner and legacy console, including their routes, service records, and start paths.
- Serve the bundled home at `/`. Match application routes as registered; do not insert or infer a locale from a URL. Leave language negotiation for separate design.
- Deliver a static OKF v0.2 bundle for architecture, administration, and app development. Defer MCP.

## Capabilities

### New Capabilities

- `portable-agent-knowledge`: versioned knowledge for external agents.

### Modified Capabilities

- `service-ops-workspace`: remove retired core service entries.
- `portal-content-rendering`: keep default paths language neutral, with custom paths owned by applications.
- `c-end-page-namespace` and `site-configuration`: stop assuming locale prefixes in registration and impact previews.
- `agent-runner`, `agent-console`, `tool-provider`: retire the first-party agent workflow.

## Impact

Core bootstrap and migration, legacy packages and tooling, default site rendering and navigation, public documentation and test coverage.
