# managed-repository-access Specification

## Purpose
Mosaic manages repository identity, scoped access, and deployment pull grants consistently across Gitea and GitLab.

## Requirements

### Requirement: Shared repository provider contract
Mosaic SHALL support Gitea and GitLab for inspecting connections, discovering and identifying repositories, creating private repositories, editing descriptions, reading branches and commits, and reading a file at a specified commit. Providers SHALL support creating, reading, and removing repository-level read-only Deploy Keys.

#### Scenario: Read a declaration for an immutable revision
- **WHEN** an operator requests a file using a repository ID and a full commit SHA
- **THEN** Mosaic reads the file at that SHA and does not substitute the current branch tip.

### Requirement: Scope and repository identity
Mosaic SHALL authorize actions in explicit namespaces and identify each managed repository by its provider instance and remote ID. Creation and binding SHALL be distinct operations.

#### Scenario: A new repository name is already occupied
- **WHEN** a create request encounters an existing name
- **THEN** Mosaic reports a conflict without binding or changing the existing repository.

#### Scenario: Repository has moved out of scope
- **WHEN** a managed repository moves to a namespace outside the authorized set
- **THEN** ordinary management actions are denied until the new scope is configured.

#### Scenario: Unbind with active references
- **WHEN** an operator unbinds a repository with application references or live or unconfirmed grants
- **THEN** Mosaic denies the unbind and leaves the remote repository in place.

### Requirement: Target-specific pull authorization
Mosaic SHALL issue a read-only pull grant for a repository and deployment target and keep provider credentials and private keys in existing secret storage. Deployment SHALL receive only the pull credential for the selected target.

#### Scenario: Retry and verify an authorization
- **WHEN** an operator retries a grant for the same repository and target
- **THEN** the same grant is recovered, and it is shown as verified only after pull verification for that target.

#### Scenario: Revocation outcome is unknown
- **WHEN** the supplier cannot confirm that a managed key is absent
- **THEN** Mosaic retains the record and shows revocation as unconfirmed.

#### Scenario: Rotate without breaking a release source
- **WHEN** a target supports rotation and the replacement key cannot be verified on the application
- **THEN** Mosaic retains the old key and does not report rotation as complete.

### Requirement: Manage and inspect repository state
Admin SHALL show authorized connections, repository state and application references, and observable pull grant status. Operators SHALL only see and perform operations permitted in their Mosaic scope. Admin SHALL manage code platform connections in the Repositories workspace and list the applications using a repository without exposing generated release source names as objects to manage.

#### Scenario: Lost response after a create request
- **WHEN** a create request times out after it has been sent
- **THEN** the operation remains queryable and no automatic resubmission or adoption occurs without proof of the remote outcome.

#### Scenario: Start registration from a repository
- **WHEN** an authorized deployment editor chooses to register from an eligible repository's detail page
- **THEN** the application registration form opens with that repository selected, and no application is created until confirmation.

#### Scenario: A candidate repository is no longer available
- **WHEN** the selected repository is no longer eligible or is outside the operator's scope
- **THEN** Admin does not preselect it, does not reveal its metadata, and shows only eligible repositories.

#### Scenario: A repository has no initial commit
- **WHEN** a repository has no default branch
- **THEN** its detail prompts the operator to push a commit before starting registration and does not offer the registration shortcut.
