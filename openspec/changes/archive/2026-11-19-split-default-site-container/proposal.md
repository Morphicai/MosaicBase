## Why

Give the built-in Default Site its own deployment, health and restart lifecycle. The service catalog should show the actual backend instead of the Portal listener.

## What Changes

- Launch Default Site as the fourth container in the standard CMS composition, with its allocated private port 8184.
- Configure Portal and the Core service catalog from the same private origin; keep the browser on Portal's existing public origin.
- Preserve the installed site, its identity, and administrator configuration. Move only the old deployment-owned address and health path to the new container.

## Capabilities

### New Capabilities

- `default-site-deployment`: Default Site deployment and service health.

### Modified Capabilities

- `client-application-host`: The default stack includes a separate renderer.
- `cms-self-hosted-runtime`: The default installation and hosted image selection include Default Site.
