## Why

Operators currently look up the same service in separate directory, runtime and declaration views. Make the application row the entry point for seeing its state and making changes.

## What Changes

- Replace the peer service tabs with one list keyed by registered service identity, with scoped details, editing and availability actions.
- Offer URL discovery and advanced manual registration from one add flow. Preserve approval of application routes and grants.
- Keep global MF management secondary and show an application's published capabilities in its details.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `service-ops-workspace`: application-centered list and scoped operations.

## Impact

Admin views, documentation and browser acceptance. Existing Core permissions and operations remain authoritative.
