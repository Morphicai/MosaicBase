## Why

Use one vocabulary in the service catalog, source tree, SDK and deployment configuration before accepting Mosaic Base from a fresh database.

## What Changes

- Align the Core, Portal and Admin service keys with their current product names and give Default Site a dedicated identity.
- Replace the remaining Mosaic names in active packages, configuration, SDK and transport contracts. **BREAKING**: old clients and stored credentials are not an upgrade target.
- Start the standard three-service stack with an empty SQLite database and leave it ready for manual setup.

## Capabilities

### New Capabilities

- `runtime-naming`: Fresh-install identifiers, caller contracts and acceptance.

### Modified Capabilities

## Impact

Core, Portal, Admin, Default Site, in-repo integrations, the CLI, Compose, deployment templates and current docs.
