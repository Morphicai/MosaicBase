# Spec Delta

## ADDED Requirements

### Requirement: Default Site and platform MF have independent runtimes

The standard stack SHALL deploy Default Site on private port 8184. Portal SHALL deliver its pages and site-owned assets. Core SHALL publish Browser MF artifacts through the reserved Portal asset route and keep Node artifacts internal. The service catalog SHALL probe the site's own health endpoint. Portal SHALL use its own service identity to read official Node Auth. Platform MF availability SHALL NOT depend on Default Site.

#### Scenario: Launch the standard stack

- **WHEN** the standard CMS stack starts
- **THEN** Default Site is healthy at its private address, its pages and site-owned assets are available through Portal, and port 8184 is not published to the host

#### Scenario: Register Default Site on a clean installation

- **WHEN** the independent Default Site is registered on a clean installation
- **THEN** its catalog entry points to its own private address and health path; no per-app MF mapping is created or required

#### Scenario: Stop Default Site without stopping Portal

- **WHEN** the Default Site process stops while Core and Portal stay available
- **THEN** Portal still serves platform Browser MF manifests and chunks and can renew the public session with its own identity; private Node asset paths are not reachable through Portal
- **AND** this does not require the Default Site's full-page login or callback routes to respond

### Requirement: Public federation routes only serve published immutable assets

Portal SHALL only serve published Browser manifests, remote entry and chunks under the reserved MF asset prefix. An unknown or unpublished path SHALL fail without involving Zone or Default Site; Node assets never appear on this route. Published digest URLs SHALL keep their content, including after new releases, rollback or restart. The current public directory SHALL use no-store.

#### Scenario: Staged and published asset visibility

- **WHEN** a caller requests a staged bundle by digest or a browser uses the digest already pinned in a previously published snapshot
- **THEN** the staged bundle is unavailable while the previously published Browser manifest and all its chunks remain readable at their original immutable URLs

## REMOVED Requirements

### Requirement: Default Site has an independent runtime
**Reason**: The new requirement also separates MF asset serving from the site and validates its service registration on a new installation.
**Migration**: No migration from the bundled renderer or previous catalog entries is provided.
