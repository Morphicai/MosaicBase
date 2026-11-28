# Build and serve application declarations

This example uses the optional tools bundled in the Mosaic Developer Kit.
The [handwritten example](README.md) produces the same wire format.

```js
// app.mosaic.mjs
import { defineApp } from "@mosaic-base/app-runtime";

export default defineApp({
  name: "Notes",
  entries: [{ id: "notes", type: "page", pathPattern: "/notes/*" }],
  appKey: "notes",
  sdkPackages: [{
    name: "sdk",
    exports: {
      published: {
        source: "./src/published.mjs",
        targets: ["browser", "node"],
        major: 1,
        description: "List published notes",
        usage: "Set the Notes scope and call list().",
      },
    },
  }],
});
```

```js
// src/published.mjs
import { defineSdk } from "@mosaic-base/app-runtime";

export default defineSdk({
  async list({ http, options }) {
    return (await http.get(`/${options.scope}/published`)).items;
  },
});
```

For asynchronous initialization or local resources, pass a factory to
`defineSdk`: it can return a promise for an object with methods and an optional
`dispose()`. The same factory can be initialized locally with a test context.

```js
// build.mjs — invoke from pnpm build
import { buildApplication } from "@mosaic-base/app-build";
import definition from "./app.mosaic.mjs";

await buildApplication({ root: import.meta.dirname, definition });
```

The build reads the SDK version from `package.json` and writes
`dist/mosaic/.well-known/`. A site without `sdkPackages` generates only the
application declaration. Build tools belong in development dependencies.
Copy the generated directory and the production dependency closure into the
application image. Use the Node handler on the registered discovery origin:

```js
import { createDiscoveryHandler } from "@mosaic-base/app-runtime/server";

const discover = createDiscoveryHandler({ root: "dist/mosaic" });

// Inside the existing Node HTTP handler:
const path = new URL(req.url, "http://discovery.local").pathname;
const result = await discover(path, req.method);
if (result) {
  res.writeHead(result.status, result.headers).end(result.body);
  return;
}
```

For hosted deployments, the handler reads the platform-injected
`MOSAIC_DEPLOYMENT_IDENTITY` from the container and uses it only on the
discovery manifest. Keep discovery on a private origin; through Portal the
application's approved public description is a separate endpoint.

To verify generated files in an independent production container:

```sh
node scripts/build-developer-kit.mjs --out /path/to/new-kit
node scripts/application-declaration-image-acceptance.mjs /path/to/new-kit
```

The acceptance script builds with only the delivered tool tarballs, starts an
isolated container, fetches the actual declaration and both targets, and checks
that the running image can serve them without the build workspace.
