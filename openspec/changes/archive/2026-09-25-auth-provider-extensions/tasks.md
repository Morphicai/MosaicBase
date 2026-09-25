# Tasks

## 1. Contract distribution

- [x] 1.1 Publish extension-facing contract types, conformance suite and mock Provider package; verify an external package can compile without importing auth-service internals.
- [x] 1.2 Implement deployment-time npm Driver allowlist and startup diagnostics; verify an unlisted package cannot be loaded or executed.

## 2. Remote Provider

- [x] 2.1 Add `identity:assert` grant and Remote Provider registration/validation; verify a service without the grant cannot assert identity.
- [x] 2.2 Implement authenticated outbound request, timeout, idempotent transaction ID and redacted error behavior; verify mock remote Provider E2E succeeds and failure fails closed.

## 3. Developer delivery

- [x] 3.1 Write remote Provider protocol, security checklist and sample microservice; verify sample and conformance suite run in CI.
