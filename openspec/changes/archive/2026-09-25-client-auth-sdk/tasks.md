# Tasks

## 1. Core SDK

- [x] 1.1 Refactor `@optimus/client-sdk` to explicit `createOptimusClient` instances and typed auth state/events; verify Node import, SSR safety and two-instance isolation.
- [x] 1.2 Preserve business APIs behind injected HTTP client and remove import-time global singleton/forced redirect behavior; verify existing collection/content/i18n tests and package build pass.

## 2. Auth bridges

- [x] 2.1 Implement Provider-neutral auth begin/complete/me/logout APIs using cookie sessions; verify SDK never persists platform tokens.
- [x] 2.2 Add optional Supabase bridge using injected Supabase client; verify login exchange and logout revocation with a mock. Browser fixture remains in 3.1.
- [x] 2.3 Add Web WeChat and mini-program bridge entry points; verify no bridge contains AppSecret or session_key.

## 3. Consumer migration

- [x] 3.1 Migrate optimus-next as first consumer with compatibility facade; verify build and C-end Auth0 login/session browser E2E.
- [x] 3.2 Publish framework-neutral integration examples and API reference; verify examples type-check against package exports.
