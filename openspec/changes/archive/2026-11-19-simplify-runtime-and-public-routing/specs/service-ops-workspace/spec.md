## ADDED Requirements

### Requirement: Retired built-in services are withdrawn
Mosaic SHALL list only Core, Portal and Mosaic Admin as built-in processes. An upgrade SHALL withdraw the old console and Agent Runner registrations without taking down independent apps or removing operation history.

#### Scenario: Upgrade a populated catalog
- **WHEN** an instance has seeded legacy Admin and Agent Runner service rows
- **THEN** neither row appears after upgrade and unrelated catalog entries are still available.
