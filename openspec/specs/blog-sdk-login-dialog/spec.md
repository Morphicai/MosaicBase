# Blog SDK login dialog Specification

## Purpose

Verify the public browser Auth SDK by consuming it in the deployed blog's comment flow.

## Requirements

### Requirement: Login dialog through the public SDK

The deployed blog SHALL load the built-in `auth.client` from the Browser projection for the same revision as the article's SSR, and use the official Auth UI. Late dialog startup SHALL reuse that projection rather than fetch the latest registry. Native modal sign-in SHALL work with Default Site stopped; the full-page fallback and configured callbacks are tested with Default Site running.

#### Scenario: Sign in and continue commenting

- **WHEN** an anonymous reader opens sign-in on a deployed article with native password sign-in configured
- **THEN** the dialog loads the built-in Browser Auth SDK without a per-app mapping, even if Default Site is stopped
- **AND** after verified sign-in it stays on the article and shows the comment form
- **AND** signing out through the SDK restores the anonymous page and the backend denies comment writes

#### Scenario: Cancel or recover from SDK failure

- **WHEN** the reader dismisses the dialog or the SDK is unavailable
- **THEN** cancellation leaves the article unchanged and restores focus
- **AND** SDK failure is visible and retryable; with Default Site running the ordinary full-page login remains available

#### Scenario: Registry activation between SSR and opening the dialog

- **WHEN** a new official release is activated after the blog sends its article HTML but before the visitor opens sign-in
- **THEN** the dialog and language interaction use the article's pinned Browser revision and do not request a different registry revision
