# deploy-platform-blog-example Specification

## Purpose

Verify deployment of a standalone blog and its integration with Portal routing and the Mosaic article publishing workflow.

## Requirements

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

### Requirement: Blog uses the shared public language preference
The blog SHALL provide the concrete entry `/blog` and details at `/blog/:id`. It SHALL use the current `platform.locale` preference for the list and the interface, and render the preferred published translation of the linked article when available. A language change SHALL preserve the current address. The blog SHALL identify the actual language on fallback content and continue serving explicitly registered legacy routes.

#### Scenario: Switch the blog list and detail without changing paths
- **WHEN** a reader selects English on the shared Shell or on a Chinese blog page, and a peer has been published in English
- **THEN** `/blog` lists English articles and the same neutral detail URL renders the English peer.

#### Scenario: Missing translation and legacy address
- **WHEN** the requested translation is unavailable or the reader follows an explicitly localized old link
- **THEN** a neutral detail displays the original published article with its actual language when no peer is available, and an explicit old link continues to display the article named by that route.

### Requirement: Comment writes follow the displayed article
A neutral blog detail SHALL display and submit comments for the actual published article, even when a visitor preference selected a peer of the URL's anchor. A successful comment SHALL return to the neutral page and stay pending until approved. The existing moderation and legacy submission flows SHALL remain available.

#### Scenario: Publish a comment from a translated neutral detail
- **WHEN** a signed-in reader views a translated peer through a neutral URL and submits a comment
- **THEN** the returned page remains the neutral page, and after approval the comment appears on the rendered peer alone.

### Requirement: Neutral blog pages update in place after a language selection
Neutral blog pages SHALL update localized content without reloading the browser document. A translated article, its comment thread, and its comment form SHALL update together when the selected page content is ready. When that read fails, the current content and form SHALL remain available and the visitor SHALL be able to retry. Unsubmitted drafts SHALL remain associated with the displayed article that they belong to.

#### Scenario: A translation changes the rendered article while the document stays mounted
- **WHEN** a visitor selects a language with a published peer
- **THEN** the current address and document are preserved, and the peer, its comment thread and its form replace the previous article's view together.

#### Scenario: Read failure after preference save
- **WHEN** saving the preference succeeded but the blog could not load its new view
- **THEN** the blog keeps the old content and retries the view when the visitor reselects that language.
