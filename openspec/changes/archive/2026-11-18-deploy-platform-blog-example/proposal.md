## Why

The deployment replay proves that an API can be reached after approval. A standalone blog will verify the same deployment flow for a page in the Mosaic public site and give operators an application they can publish to from Admin.

## What Changes

- Add a standalone blog with an article list and detail, using the Mosaic publishing workflow and the runtime articles SDK.
- Deliver it from a local private Git repository through Mosaic and Coolify, then add a C-end Zone that points to the approved deployment.
- Record the local replay and the separation between deployment approval, C-end routing, and article publication.

## Capabilities

### New Capabilities

- `deploy-platform-blog-example`: an end-to-end deployment example using the existing content, SDK and Gateway contracts.

## Impact

The change adds an example and local acceptance data. The deployment manifest parser accepts hyphens within capability segments so the example can request the existing Shell grant. It does not change the database schema or default deployment composition.
