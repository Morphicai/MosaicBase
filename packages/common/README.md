# @mosaic-base/common

Shared utilities for front and back end. **In practice this package exports its crypto helpers only** — see "What is not exported" below.

## Exports

`index.ts` currently re-exports only `utils/crypto`:

| Export | Purpose |
| --- | --- |
| `CryptoUtil` | Encryption/decryption helper class |
| `encryptPasswordFields` | Encrypt password fields before submitting |
| `decryptPasswordFields` | Decrypt them on the server |

```typescript
import { CryptoUtil, encryptPasswordFields } from "@mosaic-base/common";
```

It is a declared workspace dependency of `@mosaic-base/core` and `@mosaic-base/reference-site`, and the Docker images build it before those packages. Core's provider-secret cipher deliberately does **not** use `CryptoUtil` (it needs its own derivation), so read the consumer before assuming a helper is in use.

## Build

**This package must be built before the packages that depend on it** — the workspace link resolves through `main: dist/index.js`, not through source:

```bash
cd packages/common && pnpm build
```

Skip this step and an importer fails with `Cannot find module '@mosaic-base/common/dist/index.js'`.

## What is not exported

`index.ts` is the entire public surface. Earlier helpers that used to sit in this directory — menu constants, menu-level permission utilities, image and tree helpers, a mount hook — were removed along with their commented-out exports, and nothing outside this package can import them. Do not write code against them; if a helper is needed again, add it to `index.ts` and rebuild.

The real permission model is Core's `@Perm` permission codes plus fail-closed guards — see the [guards README](../optimus-api/src/shared/guards/README.md).

## Verify

```bash
pnpm --filter @mosaic-base/common build
```
