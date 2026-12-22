# seed-governance Specification

## Purpose
Defines an auditable, engine-neutral bootstrap-data boundary so a clean platform
installation receives the minimum safe Auth topology without preconfiguring any
tenant-owned identity provider or credential.

## Requirements

### Requirement: Clean installation bootstrap data is engine-neutral and idempotent

The platform SHALL define clean-install bootstrap data in a repository-owned
source of truth and write it through the platform's database abstraction in the
same fail-fast setup transaction as other system seed data. Re-running that
bootstrap on an already initialized database SHALL preserve existing records
rather than duplicate or overwrite them.

#### Scenario: A fresh SQLite installation is initialized

- **WHEN** an operator completes the installation flow against a fresh SQLite database
- **THEN** the platform writes the complete system and Auth bootstrap topology through
  the same installation transaction and records the current bootstrap-data revision

#### Scenario: Bootstrap is retried after an interrupted installation

- **WHEN** a prior installation transaction is rolled back and the operator retries it
- **THEN** the resulting bootstrap records are created once without duplicate-key errors

### Requirement: Auth baseline is safe and configuration-neutral

Every clean installation SHALL contain exactly the platform-owned legacy client
identity domain, local-password Connection, Realm, and default Realm binding
needed for compatible local client authentication. Bootstrap data SHALL NOT
create an Auth0, Supabase, WeChat, phone, Remote Provider, or other
tenant-owned Connection, SHALL NOT include a credential reference or secret,
and SHALL NOT make an external identity provider available by default.

#### Scenario: Administrator opens the Auth Console after initial setup

- **WHEN** a system administrator views the Auth topology after a clean installation
- **THEN** the legacy local-password baseline is visible and no third-party provider
  credential or Connection has been preconfigured

### Requirement: Existing identity data is migrated separately from bootstrap data

When a platform upgrade must map pre-existing external accounts, it SHALL run a
versioned data migration that preserves those accounts and creates only the
compatibility records required by that mapping. A clean-install bootstrap SHALL
not impersonate, synthesize, or import external identities.

#### Scenario: An existing deployment receives the Auth migration

- **WHEN** an installed deployment containing legacy external-account records is upgraded
- **THEN** its records are mapped through the versioned migration without requiring the
  installation flow to run again

### Requirement: Bootstrap-data revision and documentation are trustworthy

The recorded bootstrap-data revision and repository documentation SHALL describe
the current seed inventory and its ownership boundaries. A change to
bootstrap-data definitions SHALL update the revision and automated validation
in the same change.

#### Scenario: A contributor changes a seed definition

- **WHEN** a contributor changes bootstrap records or their ownership boundary
- **THEN** automated checks detect fixture drift and direct tests verify the documented
  inventory and Auth baseline before the change can be accepted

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

### Requirement: English bootstrap labels and new-site language

New installations SHALL use English for platform-owned role labels, notes, default administrator display name, identity boundary labels and shipped service labels. The new site's default language SHALL be en-US while retaining zh-CN as an enabled language and a correctly labelled welcome-article translation. Changes SHALL NOT translate user-owned content or change identity/service identifiers, grants or credentials. Existing site configuration SHALL remain unchanged by the label upgrade.

#### Scenario: New installation
- **WHEN** an administrator initializes a fresh instance without supplying a display name
- **THEN** the generated administrator and system labels are English and the default public site language is en-US

#### Scenario: Existing system defaults
- **WHEN** an installed instance applies the English-label migration
- **THEN** only unchanged old default labels are updated, custom labels and site configuration remain intact, and running it again has no further effect

#### Scenario: Multilingual sample content
- **WHEN** a visitor opens the welcome article in English or Chinese
- **THEN** each language reads its own corresponding content, with no English body stored as a Chinese translation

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
