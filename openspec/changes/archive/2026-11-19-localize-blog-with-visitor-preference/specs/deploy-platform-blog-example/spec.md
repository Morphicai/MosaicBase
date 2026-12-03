# Spec Delta

## ADDED Requirements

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
