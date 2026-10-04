# Tasks

## 1. Service packaging

- [ ] 1.1 Create independent Nest auth-service application using completed core/runtime contracts and exclusive Auth DB/Redis/Secret configuration; verify isolated startup and health endpoint.
- [ ] 1.2 Move C-end auth session signing and internal introspection ownership out of optimus-api without changing admin Auth; verify old API no longer issues new C-end sessions.

## 2. Routing and consumers

- [ ] 2.1 Add Gateway/Caddy public, admin and internal auth-service routes without exposing the service port; verify direct external port access is rejected.
- [ ] 2.2 Update server-sdk configuration and all in-repository L2 consumers to the single auth-service introspection endpoint; verify each service fails closed during outage without an old endpoint alias or migration flag.

## 3. Operations and rollout

- [ ] 3.1 Add Docker/Compose production topology, Redis/DB/Secret dependencies, metrics, health checks and alertable failure signals; verify compose config and health E2E.
- [ ] 3.2 Validate the complete Gateway/browser/L2 switch and rollback of the unreleased development deployment; verify no duplicate user creation and isolation/security behavior, with no legacy-session compatibility window.
