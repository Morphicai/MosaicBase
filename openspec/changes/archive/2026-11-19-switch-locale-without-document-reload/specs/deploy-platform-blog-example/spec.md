# Spec Delta

## ADDED Requirements

### Requirement: Neutral blog pages update in place after a language selection
Neutral blog pages SHALL update localized content without reloading the browser document. A translated article, its comment thread, and its comment form SHALL update together when the selected page content is ready. When that read fails, the current content and form SHALL remain available and the visitor SHALL be able to retry. Unsubmitted drafts SHALL remain associated with the displayed article that they belong to.

#### Scenario: A translation changes the rendered article while the document stays mounted
- **WHEN** a visitor selects a language with a published peer
- **THEN** the current address and document are preserved, and the peer, its comment thread and its form replace the previous article's view together.

#### Scenario: Read failure after preference save
- **WHEN** saving the preference succeeded but the blog could not load its new view
- **THEN** the blog keeps the old content and retries the view when the visitor reselects that language.
