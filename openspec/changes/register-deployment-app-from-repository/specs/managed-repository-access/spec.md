# Spec Delta

## ADDED Requirements

### Requirement: Register a deployable application from a managed repository
Admin and Core SHALL let an authorized deployment editor select a bound repository and a branch and preview its root `mosaic.app.yaml` at the full commit SHA resolved for that branch. Confirmation SHALL register the validated declaration and save the selected branch as part of the application configuration.

#### Scenario: Register without a deployment target
- **WHEN** an authorized editor selects an available repository and confirms a valid declaration, and no deployment target exists
- **THEN** Mosaic saves the application and shows that a target is needed only to deploy it.

#### Scenario: Branch advances while the editor reviews a preview
- **WHEN** the editor submits a preview and the selected branch no longer points to that commit
- **THEN** Mosaic asks the editor to refresh and review the declaration again, without creating an application or release source.

#### Scenario: The selected branch has no usable deployment declaration
- **WHEN** a repository is empty, the file is missing, the declaration fails validation, or its explicit repository or branch disagrees with the selection
- **THEN** Mosaic shows the relevant error and leaves both application and release source unchanged.

#### Scenario: Repository access is revoked after preview
- **WHEN** the actor loses deployment write permission or repository scope, or the repository is unbound, archived, or disabled before confirmation
- **THEN** Mosaic rejects the registration and does not create or update a release source or application.

### Requirement: Reuse one managed release source per repository
Mosaic SHALL keep at most one release source for a bound repository. Registration SHALL resolve it by repository identity, creating it only on the first successful registration. The application SHALL keep its own declaration and name. Admin SHALL continue to support registration from a manually configured Git address or image.

#### Scenario: Two applications use the same repository
- **WHEN** distinct valid application declarations are registered from the same repository, including concurrent requests from two branches
- **THEN** they reference the same managed release source and retain independent names, branches and deployment configuration.

#### Scenario: Duplicate application name or failed registration
- **WHEN** registration fails, including a repeated submission for an existing application name
- **THEN** Mosaic does not create a second application or leave a new unused release source from the failed request.

#### Scenario: A fresh installation starts without managed release sources
- **WHEN** the database is initialized and a repository is bound without registering an application
- **THEN** no release source is created until the first successful application registration.

#### Scenario: Repository with no application or live grant is unbound
- **WHEN** an operator unbinds a repository that has no application references and no live or unconfirmed pull grants
- **THEN** Mosaic removes its unused managed release source and the local binding; the remote repository and deployment history are unchanged.

### Requirement: Deploy an application with its registered source
A deployment SHALL use the application's saved release configuration. Publishing to a target SHALL continue to require that target's active read-only pull grant for the managed repository. The declaration preview SHA SHALL NOT be reported as the deployed revision.

#### Scenario: Publishing to a target without a pull grant
- **WHEN** an authorized publisher selects a target without an active pull grant for the repository
- **THEN** Mosaic explains which target needs authorization and does not start a provider deployment; the application remains registered.

#### Scenario: Publishing after the source or branch advances
- **WHEN** the configured release branch advances after the application was registered and an authorized publisher starts a deployment on an authorized target
- **THEN** the provider builds from the configured branch and Mosaic records the actual revision if the provider reports it.

#### Scenario: A managed application declaration is updated
- **WHEN** an editor updates a managed declaration
- **THEN** omitting the branch keeps the registered branch, and declaring a different branch rejects the update.
