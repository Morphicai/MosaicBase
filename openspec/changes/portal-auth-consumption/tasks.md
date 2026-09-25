# Tasks

## 1. SDK Auth consumption

- [ ] 1.1 Add Realm method discovery, native credential begin/complete, registration and Auth session refresh APIs to client-sdk; verify token/password are never persisted.
- [ ] 1.2 Update SDK unit tests for descriptor validation, Cookie-only refresh and unauthenticated state handling; verify package build and tests pass.

## 2. Portal login and profile

- [ ] 2.1 Replace Portal environment-variable availability checks and deleted client-user endpoints with Realm discovery and Auth API calls; verify only enabled Connections render.
- [ ] 2.2 Render username-password fields and registration from public Policy, route Auth0 redirect and Supabase host bridge by descriptor; verify no Provider token enters Portal storage.
- [ ] 2.3 Consume unified Profile View and Auth session refresh/logout; verify external nickname/avatar/provider email render without treating them as login identifiers.

## 3. Old consumer cleanup and acceptance

- [ ] 3.1 Remove old endpoint defaults from auth-ui, Portal examples, API docs and sample data; verify repository scan has no live references to deleted client-user auth endpoints.
- [ ] 3.2 Add Portal browser E2E for native registration/login, Auth0, Supabase, refresh/logout and disabled Connection behavior; verify Cookie-only session behavior.
- [ ] 3.3 Run client-sdk tests, Portal build, API/Auth regression suite and real-provider E2E; verify no Auth0/Supabase regression.
