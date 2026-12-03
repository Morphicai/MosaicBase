# deploy-demo: app deployment example

This single-file Node 22 app has no dependencies. It is the fixture for verifying manual
deployment, healthy state and access through the provider's domain.

| File | Purpose |
| --- | --- |
| `server.mjs` | HTTP server with `/healthz` and a JSON request counter at `/` |
| `Dockerfile` | Single-stage `node:22-alpine` build |
| `mosaic.app.yaml` | Deployment manifest: repository, domain, port and health check |

## Run locally

```sh
node examples/deploy-demo/server.mjs
curl localhost:3100/healthz
```

The default port is 3100; set `PORT` to override it.

## Replay manual deployment

1. Prepare the [optional deployment sidecars](../../deploy/README.md#app-deployment-optional).
   Set `domains.prod` and `source.url` in the example manifest for your environment. The SSH URL
   must be reachable from the Coolify build target.
2. Create the Gitea repository and push the demo files at its root, to the branch declared in the
   manifest. The walkthrough can prepare the repository without deploying when run with
   `--app demo --repo <owner>/demo` and without `--manifest`; it does not push Git commits.
3. Use the same repository when registering and triggering. From the Mosaic repository root:

   ```sh
   node scripts/deploy-loop-walkthrough.mjs --app demo --repo YOUR_OWNER/demo \
     --manifest examples/deploy-demo/mosaic.app.yaml --trigger
   node deploy/probe.mjs --level deploy --app-name demo --json
   ```

   If the app is already registered, the walkthrough reuses it; sync changes to its registered
   manifest separately. A passing deployment probe requires D1–D4 to pass.
