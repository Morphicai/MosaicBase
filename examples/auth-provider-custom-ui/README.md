# Custom login component example

`server.ts` is the server entry: `createExampleLoginDriver(verify)` injects a real provider verification function and returns a Driver whose prepare/authenticate actions the adapter manages. It returns only a `VerifiedExternalIdentity` — the platform owns RCAM and the session.

`ExampleLogin.tsx` is the frontend entry: it manages its own interaction state, runs actions through the bridge, and hands a short-lived completion ticket to `onReady`. The component never touches the platform-initiated token and never declares a platform `userId`.

`DemoPage.tsx` registers the component in the example app. Run
`node scripts/auth-login-modes-ui-e2e.mjs` from the repository root after building Auth SDK and Auth
UI. It starts the example on a temporary localhost port and provides the fixture Realm through
Playwright. There is no Portal or Content route for this example.

Tests inject a deterministic verifier — that is not a real provider authentication capability. When shipping your own extension, publish server and React as separate entry points, register a Runtime Driver and a Config Adapter, and control access through the existing deployment allowlist. Manifest `runtimeMethods` and `describePublicMethod` both declare all three current modes, and `begin` for custom-ui returns the same `componentKey`. Provider tokens and secrets exist only on the server side.

The full design is in [the three login modes](../../docs/AUTH_LOGIN_MODES_DESIGN.md).
