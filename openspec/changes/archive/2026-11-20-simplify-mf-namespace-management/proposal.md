## Why

Mosaic consumers use capabilities from a published MF package. Per-capability registration and per-runtime manual approval add work without proving runtime compatibility. The platform should own namespace consistency and package activation, while showing the publisher's metadata.

## What Changes

- Derive each application's exclusive MF namespace as `app.<appKey>`. Do not ask operators for a second identifier or a separate namespace grant.
- Automatically discover valid releases from integrated applications when MF extensions are allowed. Check ownership, structure, and artifact integrity without executing the code.
- Remove manual MF reviews and separate capability records. Display capability descriptions and declared contract versions as read-only metadata; prevent duplicate capability IDs in an active snapshot.
- Keep explicit package version activation, disable, rollback, official reservations and independent private Node asset authorization. Do not auto-activate a discovery.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `capability-module-management`: derive ownership from app identity; reconcile and project package declarations without manual review or separately governed capabilities.

- `federated-capability-loading`: unselected releases remain outside the runtime projection.
- `public-application-discovery`: the public document reflects selected Browser releases.

## Impact

Core registry, application discovery, MF permissions and storage, Admin service workspace, MF documentation, and acceptance tests. Consumers keep the existing capability ID and snapshot protocol.
