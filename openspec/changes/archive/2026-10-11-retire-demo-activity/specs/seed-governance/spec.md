## ADDED Requirements

### Requirement: Retired demonstration applications are absent from installation and upgrades

The platform SHALL NOT bootstrap the retired demo-activity entry or advertise its permission namespace. Upgrades SHALL remove only that demonstration's registry, manifest history, dedicated configuration collection and role grants. Other services, user content and unrelated grants SHALL remain available. Restarting or retrying installation SHALL NOT recreate the retired entry.

#### Scenario: Fresh installation
- **WHEN** an administrator initializes a new instance
- **THEN** the directory and application menu do not include demo-activity

#### Scenario: Existing demonstration data
- **WHEN** an existing instance runs the retirement migration
- **THEN** demo-activity and its dedicated test configuration/grants are removed, other service registrations and business data remain unchanged, and children formerly grouped under the removed entry become top-level

#### Scenario: Retired route access
- **WHEN** a user opens the removed demo-activity embed entry or Gateway scope
- **THEN** no child identity is issued and the Gateway does not route to the retired service
