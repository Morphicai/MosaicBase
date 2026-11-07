# Custom login component example

`server.ts` is the server entry: `createExampleLoginDriver(verify)` injects a real provider verification function and returns a Driver whose prepare/authenticate actions the adapter manages. It returns only a `VerifiedExternalIdentity` — the platform owns RCAM and the session.

`ExampleLogin.tsx` is the frontend entry: it manages its own interaction state, runs actions through the bridge, and hands a short-lived completion ticket to `onReady`. The component never touches the platform-initiated token and never declares a platform `userId`.

The Portal development example page is `/examples/auth-custom-ui`. The component registers in the local registry and is used only when the Realm's public method actually declares `mode: custom-ui, ui: { componentKey: 'example-login' }`. Production isolation follows the existing `/examples` policy.

Tests inject a deterministic verifier — that is not a real provider authentication capability. When shipping your own extension, publish server and React as separate entry points, register a Runtime Driver and a Config Adapter, and control access through the existing deployment allowlist. Manifest `runtimeMethods` and `describePublicMethod` both declare all three current modes, and `begin` for custom-ui returns the same `componentKey`. Provider tokens and secrets exist only on the server side.

The full design is in [the three login modes](../../docs/AUTH_LOGIN_MODES_DESIGN.md).
