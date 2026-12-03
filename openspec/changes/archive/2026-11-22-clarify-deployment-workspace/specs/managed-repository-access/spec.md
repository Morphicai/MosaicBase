# Spec Delta

## MODIFIED Requirements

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
