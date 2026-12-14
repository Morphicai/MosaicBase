## ADDED Requirements

### Requirement: Deployable applications have a presentation name

The deployment manifest SHALL accept an optional `displayName` as a non-empty single-line label of at most 128 characters. Admin SHALL use the label on deployment views, and the application summary returned by MCP SHALL expose it alongside the stable application identifier.

#### Scenario: Display the configured label after manifest sync

- **WHEN** an operator synchronizes an application manifest that declares a valid `displayName`
- **THEN** deployment views display the configured label
- **AND** deployment authorization and supplier resource selection continue to use the registered `name`

#### Scenario: Use the application identifier as the default label

- **WHEN** an application manifest omits `displayName`
- **THEN** deployment views display its registered `name`
