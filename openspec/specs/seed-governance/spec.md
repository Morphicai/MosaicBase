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
