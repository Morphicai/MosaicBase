## Purpose

Define the service, application and integration identifiers used by an empty Mosaic Base installation.

## ADDED Requirements

### Requirement: Mosaic identities for a clean installation

The standard install SHALL use `mosaic-core`, `mosaic-portal`, and `mosaic-admin` as catalog keys. The bundled web application SHALL use `mosaic-default-site` for its service identity and Shell application mapping. The official website is a separately registered application.

#### Scenario: Bootstrap from empty storage

- **WHEN** the standard Compose stack starts with an empty SQLite database
- **THEN** Core, Portal and Admin become healthy, the Portal homepage responds, and Admin displays the first-install form without an existing administrator

### Requirement: Matching Mosaic integration contracts

The SDK, deployment configuration, discovery, and embedded admin transport SHALL use the Mosaic identifiers supported by their corresponding providers.

#### Scenario: Current integration builds against the same contract

- **WHEN** a consumer builds using the Mosaic SDK and uses the documented configuration and transport
- **THEN** service identity derivation, requested audience, discovery and embedded admin messages match the producer's contract
