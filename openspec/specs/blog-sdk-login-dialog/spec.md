# Blog SDK login dialog Specification

## Purpose

Verify the public browser Auth SDK by consuming it in the deployed blog's comment flow.

## Requirements

### Requirement: Login dialog through the public SDK

The deployed blog SHALL use its public Shell mapping and official Auth UI to sign a reader in from the article.

#### Scenario: Sign in and continue commenting

- **WHEN** an anonymous reader opens sign-in on a deployed article
- **THEN** the article opens a dialog and loads its selected browser Auth SDK
- **AND** after verified sign-in it stays on the article and shows the comment form
- **AND** signing out through the SDK restores the anonymous page and the backend denies comment writes

#### Scenario: Cancel or recover from SDK failure

- **WHEN** the reader dismisses the dialog or the selected SDK is unavailable
- **THEN** cancellation leaves the article unchanged and restores focus
- **AND** the ordinary Portal login link remains available if the dialog cannot load
