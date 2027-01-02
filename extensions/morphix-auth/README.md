# Morphix Dev login driver

Build the server driver from the Mosaic workspace after installing its dependencies.

```sh
node extensions/morphix-auth/build-image.mjs core --check
node extensions/morphix-auth/build-image.mjs core morphix-dev-core:login
```

Use role `single` for an all-in-one install.

Set `MORPHIX_MOSAIC_LOGIN_ENABLED=1`, `MORPHIX_MOSAIC_LOGIN_CENTER=https://cms.dev.morphix.app`
and the same `MORPHIX_MOSAIC_LOGIN_CONNECTION` on Core and Morphix API.
Core additionally requires `AUTH_NPM_PROVIDER_ALLOWLIST` to include `morphix`,
`MOSAIC_PORTAL_PUBLIC_URL` equal to the center, `MOSAIC_PORTAL_ROUTING_SECRET`,
host-only cookies (unset `COOKIE_DOMAIN`), `MORPHIX_MOSAIC_LOGIN_API` as an exact HTTPS origin,
and the API's matching `MORPHIX_MOSAIC_LOGIN_AUDIENCE`, `MORPHIX_MOSAIC_LOGIN_ISSUER`
and protected `MORPHIX_MOSAIC_LOGIN_SECRET`. Inject secrets only at runtime.

Publish the direct `morphix` method with empty public configuration to the existing
`default-client` Realm. Enable browser MF extensions on Core. Select the Web AuthDialog release in the browser registry.
Marketing mounts the remote into the current document and completes the transaction with the auth SDK.
The SDK verifies the access and center session IDs. Disable the method before retiring the driver.
