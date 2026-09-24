# Tasks

## 1. Service packaging

- [ ] 1.1 Create independent Nest auth-service application using completed core/runtime contracts and exclusive Auth DB/Redis/Secret configuration; verify isolated startup and health endpoint.
- [ ] 1.2 Move C-end auth session signing and internal introspection ownership out of optimus-api without changing admin Auth; verify old API no longer issues new C-end sessions.

## 2. Routing and consumers

- [ ] 2.1 Add Gateway/Caddy public, admin and internal auth-service routes without exposing the service port; verify direct external port access is rejected.
- [ ] 2.2 Add server-sdk endpoint migration flag and switch L2 services one by one; verify each service introspects against auth-service and fails closed during outage.

## 3. Operations and rollout

- [ ] 3.1 Add Docker/Compose production topology, Redis/DB/Secret dependencies, metrics, health checks and alertable failure signals; verify compose config and health E2E.
- [ ] 3.2 Run shadow, canary, full switch and rollback rehearsal; verify session compatibility window, no duplicate user creation and complete browser/L2 E2E evidence.
