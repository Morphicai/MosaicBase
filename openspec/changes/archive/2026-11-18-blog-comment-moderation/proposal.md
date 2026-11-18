## Why

The deployed blog needs a reader interaction and a controlled operational surface in Mosaic Admin.

## What Changes

- Add article comments using the existing Mosaic reader login and the blog's own persistent data.
- Add an embedded moderation panel with separate read and write permissions.
- Roll out through the existing private Git, deployment, integration approval, and service registration flow.

## Capabilities

### New Capabilities

- `blog-comment-moderation`: signed comment submission and a moderated public projection.

## Impact

The standalone blog gets one persistent volume, one new capability request and a distinct embedding entry. No Core database schema is changed.
