## Purpose

Define the deployment boundary, network address and observable health of Mosaic's built-in site.

## ADDED Requirements

### Requirement: Default Site has an independent runtime

The standard stack SHALL deploy Default Site in a dedicated container on private port 8184. Portal SHALL be the browser's entry for page rendering, assets and platform APIs. The service catalog SHALL probe the site's own health endpoint at its private address.

#### Scenario: Launch the standard stack

- **WHEN** the standard CMS stack is started
- **THEN** the Default Site is healthy on the private network, its homepage and assets are available through Portal, and port 8184 is not published to the host

#### Scenario: Move an installation from the bundled renderer

- **WHEN** an installed stack moves to the independent site and the catalog entry still points at the previous Portal address
- **THEN** the built-in site's stock address and health path are updated without recreating administrator accounts, changing the site application identity or replacing saved MF mappings
