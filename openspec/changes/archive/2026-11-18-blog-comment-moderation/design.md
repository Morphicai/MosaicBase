## Decisions

- Reuse the Portal login and the Shell-selected Auth SDK; accept only the current verified reader identity. A localized same-origin form reaches the blog through its public API scope. Resolve the published article on write and store its stable CMS ID.
- Each comment starts pending. The blog exposes only approved comments in its public article page. Store text as plain text with sizes and per-reader submission bounds.
- Register the admin embed separately, and target the same managed deployment. Declare the comments permission namespace through the service manifest. Require a signed admin Gateway request and a current delegated identity with the exact owner and scope, then check the read or write permission server-side.
- SQLite lives on the app's persistent volume and migrates at boot. Moderation uses optimistic versions to reject stale actions. Only the existing deployment operator triggers a release; a platform administrator approves the new introspection grant.
