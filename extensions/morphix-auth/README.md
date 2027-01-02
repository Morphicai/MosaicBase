# Morphix Dev login images

Run from Mosaic root with Docker Buildx and a Web checkout containing commit
`6aef14629c8151463683f6749cbbe3d01c8fd461` and its frozen pnpm install.
The wrapper verifies the Web source blobs, esbuild version and provider digest.
The wrapper adds `--minify-whitespace` to Web’s `build:mosaic-login-provider` command to remove path-dependent source comments.
Only the compiled Web component and server Driver enter the extra build context.

```sh
node extensions/morphix-auth/build-image.mjs ../web core --check
node extensions/morphix-auth/build-image.mjs ../web core morphix-dev-core:login
node extensions/morphix-auth/build-image.mjs ../web default-site morphix-dev-site:login
```

For an all-in-one install, use role `single`. The image tag builds and loads
locally. `--check` only builds the two artifacts and verifies the Dockerfile markers.

Set `MORPHIX_MOSAIC_LOGIN_ENABLED=1`, `MORPHIX_MOSAIC_LOGIN_CENTER=https://cms.dev.morphix.app`
and the same `MORPHIX_MOSAIC_LOGIN_CONNECTION` on Core, Default Site and Morphix API.
Core additionally requires `AUTH_NPM_PROVIDER_ALLOWLIST` to include `morphix`,
`MOSAIC_PORTAL_PUBLIC_URL` equal to the center, `MOSAIC_PORTAL_ROUTING_SECRET`,
host-only cookies (unset `COOKIE_DOMAIN`), `MORPHIX_MOSAIC_LOGIN_API` as an exact HTTPS origin,
and the API's matching `MORPHIX_MOSAIC_LOGIN_AUDIENCE`, `MORPHIX_MOSAIC_LOGIN_ISSUER`
and protected `MORPHIX_MOSAIC_LOGIN_SECRET`. Inject secrets only at runtime.

Publish the direct `morphix` method with empty public configuration to the existing
`default-client` Realm. The same-origin parent loads `/auth/login-embed/morphix#<attempt>`
with a fresh 32-byte base64url attempt. Web serves the form at
`https://chat.dev.morphix.app/auth/embed`. The SDK verifies the access and center
session IDs before notifying the parent. Disable the method before removing the
allowlist entry and the opt-in settings together on rollback.
