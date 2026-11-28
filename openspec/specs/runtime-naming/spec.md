# runtime-naming Specification

## Purpose
Define the service, application and integration identifiers used by an empty Mosaic Base installation.

## Requirements

### Requirement: Mosaic identities for a clean installation

The standard install SHALL use `mosaic-core`, `mosaic-portal`, and `mosaic-admin` as catalog keys. The bundled web application's service and runtime consumer identity SHALL be `mosaic-default-site`; the official website has its own application identity. Neither identity owns copies of the platform capability IDs or needs its own MF mapping.

#### Scenario: Bootstrap from empty storage

- **WHEN** the standard Compose stack starts with an empty SQLite database
- **THEN** Core, Portal and Admin become healthy, the Portal homepage responds, and Admin displays the first-install form without an existing administrator or a per-application capability mapping

### Requirement: Matching Mosaic integration contracts

The SDK, deployment configuration, discovery, and embedded admin transport SHALL use the Mosaic identifiers supported by their corresponding providers.

#### Scenario: Current integration builds against the same contract

- **WHEN** a consumer builds using the Mosaic SDK and uses the documented configuration and transport
- **THEN** service identity derivation, requested audience, discovery and embedded admin messages match the producer's contract
