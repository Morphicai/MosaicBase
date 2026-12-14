# Spec Delta

## MODIFIED Requirements

### Requirement: Shared repository provider contract
Mosaic SHALL use one contract for GitHub, Gitea and GitLab to inspect connections, discover and identify repositories, create private repositories, edit descriptions, read branches and commits, and read files at an exact commit. Providers SHALL create, read and remove repository-level read-only Deploy Keys. Onboarding SHALL reuse this contract.

#### Scenario: Read a declaration for an immutable revision
- **WHEN** an operator requests a file using a repository ID and a full commit SHA
- **THEN** Mosaic reads the file at that SHA and does not substitute the current branch tip.

#### Scenario: Select a provider by discovered strategy
- **WHEN** an Agent chooses GitHub App Manifest for GitHub or access-token onboarding for Gitea/GitLab
- **THEN** the READY connection confirms the selected namespace is readable and bindable; read-only Deploy Key support is a provider mechanism, and only an explicit, authorized repository-by-Target grant may exercise it

#### Scenario: Namespace support differs without weakening the common model
- **WHEN** onboarding discovers GitHub organizations, Gitea users/organizations, or GitLab users/groups/subgroups
- **THEN** each remote namespace retains a stable ID and normalized kind/path/parent identity, and unsupported variants are rejected rather than emulated with an arbitrary path

#### Scenario: Additive namespace references keep existing callers valid
- **WHEN** an existing caller supplies only an ID/path for an already supported namespace, or a new caller supplies kind for a user/subgroup
- **THEN** the former keeps its established behavior and the latter receives kind-aware dispatch; `ProviderNamespace` retains optional kind, parentId and depth, and callers can supply an optional namespaceRef without creating a parallel provider contract

#### Scenario: GitLab user namespace never uses group APIs
- **WHEN** an operator discovers, binds, or resolves a repository in a GitLab user namespace
- **THEN** Mosaic dispatches by persisted user kind and remote project identity and never calls a group namespace endpoint for that user

#### Scenario: GitLab reads preserve kind-aware scope
- **WHEN** Mosaic lists branches or commits, or reads a manifest at a full SHA for a GitLab user/group/subgroup repository
- **THEN** each operation rechecks the repository's current persisted namespace kind and explicit authorization; user reads do not resolve through group APIs and parent groups do not authorize unselected subgroups

#### Scenario: Future read-only clone credential remains an extension
- **WHEN** a future provider cannot meet a deployment need with a Deploy Key but can issue another read-only clone credential
- **THEN** ReleaseCredentialProvider SPI can advertise that type without changing repository identity or MCP setup tools; the first version need not implement it and never exposes credential material

### Requirement: Scope and repository identity
Mosaic SHALL authorize explicit namespaces and identify each repository by provider instance and remote ID. Creation and binding SHALL be distinct operations. Connections and bindings SHALL persist verified instance and namespace identity and enforce uniqueness. Subsequent use SHALL recheck operator, installation, token and namespace authorization.

#### Scenario: A new repository name is already occupied
- **WHEN** a create request encounters an existing name
- **THEN** Mosaic reports a conflict without binding or changing the existing repository.

#### Scenario: Repository has moved out of scope
- **WHEN** a managed repository moves to a namespace outside the authorized set
- **THEN** ordinary management actions are denied until the new scope is configured.

#### Scenario: Unbind with active references
- **WHEN** an operator unbinds a repository with application references or live or unconfirmed grants
- **THEN** Mosaic denies the unbind and leaves the remote repository in place.

#### Scenario: Same remote ID on different instances
- **WHEN** two provider instances return the same numeric repository or namespace ID
- **THEN** Mosaic keeps their bindings, callbacks, credentials and authorization separate by stable instance identity

#### Scenario: Permission is revoked after binding
- **WHEN** the remote token/installation loses access, the repository leaves its selected namespace, or the caller is removed as a connection operator
- **THEN** subsequent discovery, binding, reads and deployment checks fail closed without deleting history or exposing metadata to the revoked caller

#### Scenario: Existing connections and bindings are backfilled
- **WHEN** the identity migration reverifies existing connections and managed repositories on each supported database
- **THEN** it persists instanceKey and namespace kind/path/parent/depth, enforces unique connection instance and `(instanceKey, remoteId)` identity, and preserves valid existing bindings without runtime legacy branches

#### Scenario: Backfill cannot prove identity
- **WHEN** existing rows have conflicting instance identities or cannot reverify their remote account, namespace or repository
- **THEN** migration reports a governed reconciliation item instead of merging by name/path, and runtime code does not infer missing identity through a legacy compatibility branch

#### Scenario: A future namespace kind retains stable hierarchy semantics
- **WHEN** a provider introduces another namespace kind with parent and depth
- **THEN** discovery can preserve the new kind without changing explicit scope or descendant rules, and unsupported operations fail closed instead of dispatching it as a group
