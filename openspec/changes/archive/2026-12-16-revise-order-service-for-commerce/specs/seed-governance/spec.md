## ADDED Requirements

### Requirement: The Commerce service is explicitly enabled in Mosaic

Mosaic SHALL provide an optional composition that runs the independently buildable order-service image alongside Core and Portal. The first release SHALL initialize an empty order database. An authorized operator SHALL explicitly enable Commerce through the service catalog. Activation SHALL require a healthy service and approved `commerce/v1` Gateway targets for buyers, Admin and backend services.

#### Scenario: Independent image and composed deployment

- **WHEN** an operator builds the order-service image from a clean checkout and enables the optional Commerce composition
- **THEN** the image SHALL initialize its own empty order storage and pass health checks independently of the Core build. The authorized operator can approve its routes and Admin entry

#### Scenario: Composition is started without Commerce approval

- **WHEN** the optional container starts but the service catalog entries have yet to be approved
- **THEN** the Gateway SHALL leave Commerce inaccessible and Admin SHALL show no Commerce business entry

#### Scenario: An approved installation is restarted or disabled

- **WHEN** Mosaic and the order service restart after approval, or the operator disables Commerce through the catalog
- **THEN** a restart SHALL preserve approved routing and data without duplicate registration, and disabling SHALL withdraw the Commerce entries and route access while preserving persisted data

## MODIFIED Requirements

### Requirement: Deferred business applications are not registered or exposed

The platform SHALL NOT automatically register deferred partner-service, marketing-service or order-service during startup or Setup. The deferral migration SHALL remove their obsolete registrations and manifest history. Deferred applications SHALL be absent from administration menus, service listings and Gateway routing. The administration workspace SHALL NOT add placeholder entries for them.

#### Scenario: Fresh installation and restart

- **WHEN** the platform starts, completes Setup or restarts with business-service addresses configured and Commerce has not been explicitly approved
- **THEN** none of the three deferred applications is automatically registered or exposed in the administration menu

#### Scenario: Old entry access

- **WHEN** a user follows a former embedded application or Gateway route after cleanup
- **THEN** the platform issues no child identity and routes no request to a deferred service

### Requirement: Deferred removal preserves unrelated data and documentation

Other service registrations, business data and existing role grants SHALL remain intact. Documentation SHALL describe partner-service and marketing-service as coming soon, and order-service as an opt-in Commerce capability with separate enablement instructions.

#### Scenario: Existing registration cleanup

- **WHEN** an installed instance applies the deferral migration
- **THEN** only the three exact registrations and their manifest histories are removed, unrelated children become top-level and other data and grants are retained
