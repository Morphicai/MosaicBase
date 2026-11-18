## Why

Readers currently leave the article to sign in. An embedded sign-in dialog keeps the comment flow on the article and proves that a standalone deployed app can consume the public SDK artifacts.

## What Changes

- Add a progressively enhanced native sign-in dialog to the blog, using the public Shell bootstrap and shared Auth UI.
- Verify the shared browser Auth session before switching back to the comment form. Keep the existing Portal login link as a fallback.
- Verify the official SDK exports from the deployed app, without changing Core authentication or the comment permission rules.

## Capabilities

### New Capabilities

- `blog-sdk-login-dialog`: a deployed, standalone consumer of the public Auth SDK and Auth UI.

## Impact

Adds a browser asset built from local developer kit artifacts. No changes to credentials, deployment approvals, or comment data.
