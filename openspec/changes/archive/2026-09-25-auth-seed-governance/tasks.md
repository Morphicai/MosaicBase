# Tasks

## 1. Seed source and Auth baseline

- [x] 1.1 Export the current clean-install seed revision with the seed definitions and document the real 10-table/128-row inventory; verify stale 2025/94-row references are removed or explicitly historical.
- [x] 1.2 Add a pure legacy Auth baseline definition and an idempotent TypeORM `QueryRunner` writer for its domain, local-password Connection, Realm and default binding; verify it writes no credential, secret, or third-party Connection.

## 2. Single execution path

- [x] 2.1 Invoke the Auth baseline writer from the existing setup-time SeedRunner and remove the SQLite startup-only bootstrap path; verify a failed setup transaction cannot leave Auth baseline rows behind.
- [x] 2.2 Refactor the legacy Auth migration to reuse the shared static baseline before its existing-account backfill; verify the migration retains its disabled legacy-external compatibility mapping.

## 3. Governance verification

- [x] 3.1 Add direct tests for the 128-row seed inventory, Auth baseline idempotency, redaction boundary and SQLite setup transaction; verify the relevant optimus-api suites pass.
- [x] 3.2 Run fixture-sync, permission, SQLite setup, build and strict OpenSpec validation; record the result in the architecture and seed-governance documentation.
