# Spec Delta

## MODIFIED Requirements

### Requirement: Mosaic identities for a clean installation

The standard install SHALL use `mosaic-core`, `mosaic-portal`, and `mosaic-admin` as catalog keys. The bundled web application's service and runtime consumer identity SHALL be `mosaic-default-site`; the official website has its own application identity. Neither identity owns copies of the platform capability IDs or needs its own MF mapping.

#### Scenario: Bootstrap from empty storage

- **WHEN** the standard Compose stack starts with an empty SQLite database
- **THEN** Core, Portal and Admin become healthy, the Portal homepage responds, and Admin displays the first-install form without an existing administrator or a per-application capability mapping
