# Runtime naming verification

- Built all three default Compose images. Recreated the existing local Compose project with new volumes at the default published ports.
- Proved the SQLite volume was empty before startup. Core applied 48 migrations; the default service and Shell application used `mosaic-default-site`; the operator, customer and deployment counts were zero.
- P0 passed all 10 checks with `needsSetup=true`. Edge loaded Setup with four editable fields and loaded the Portal homepage without uncaught errors. The Setup form was left unsubmitted.
- Seven targeted Core suites passed 67 checks, including SQLite installation, duplicate Setup, admin login, service identity, discovery and Gateway behavior. The SDK, Portal, CLI and Compose contract suites also passed. The independent official site compiled its SDK examples and built locally.
- Package, ports, documentation, SDK use and permission catalog checks passed. The permission endpoint snapshot still lists new routes from the pre-existing feature changes and was not refreshed as part of the naming change.
