## ADDED Requirements

### Requirement: Deferred business applications are absent from the active platform

The platform SHALL NOT automatically register partner-service, marketing-service or order-service during startup or Setup while these businesses are deferred. Upgrades SHALL remove their registry and manifest-history records so they are absent from administration menus, service listings and Gateway routing. Other service registrations, business data and existing role grants SHALL remain intact. Documentation SHALL describe these applications as coming soon; the administration workspace SHALL NOT add placeholder entries for them.

#### Scenario: Fresh installation and restart
- **WHEN** the platform starts, completes Setup or restarts with business-service addresses configured
- **THEN** none of the three deferred applications is automatically registered or exposed in the administration menu

#### Scenario: Existing registration cleanup
- **WHEN** an installed instance applies the deferral migration
- **THEN** only the three exact registrations and their manifest histories are removed, unrelated children become top-level and other data and grants are retained

#### Scenario: Old entry access
- **WHEN** a user follows a former embedded application or Gateway route after cleanup
- **THEN** the platform issues no child identity and routes no request to a deferred service
