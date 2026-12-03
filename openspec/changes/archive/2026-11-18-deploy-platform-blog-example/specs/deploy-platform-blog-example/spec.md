## Purpose

Verify deployment of a standalone blog and its integration with Portal routing and the Mosaic article publishing workflow.

## ADDED Requirements

### Requirement: Blog delivery and C-end discovery

The blog example SHALL run from a real deployment and display its content in the Mosaic public site through a registered Zone whose target is the deploy-managed service.

#### Scenario: Deployment and Zone routing

- **WHEN** the source commit is built by Coolify but the integration has not been approved
- **THEN** the liveness endpoint is reachable at the provider and the scoped Gateway endpoint is closed
- **AND** after approval and Zone registration, the C-end navigation leads to the blog list and a detail page through the signed page Gateway
- **AND** the provider cannot serve the same HTML without an authorized Gateway context

### Requirement: Platform-owned article lifecycle

The blog SHALL read only published articles from its configured CMS category using the runtime-selected Mosaic articles SDK.

#### Scenario: Draft, publish, and edit

- **WHEN** an editor saves an unpublished article or a new draft of a previously published article
- **THEN** an unpublished article is not listed or readable and an already published article keeps its published version until the editor explicitly publishes the new snapshot
- **AND** after publication the blog displays the approved snapshot without rebuilding the blog
