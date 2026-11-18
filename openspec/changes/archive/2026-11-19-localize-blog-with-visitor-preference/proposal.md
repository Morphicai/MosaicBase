# Proposal

## Why

The deployed blog already follows Shell language preferences for comment labels, but readers have to navigate to a language-specific address to change the list or article. The blog should exercise the same preference throughout the public experience.

## What Changes

- Register `/blog/*` as the concrete blog entry and use `platform.locale` for the list, published article translation, and interface dictionaries.
- Add the blog's own language picker. Switching refreshes the current address; old explicitly localized links continue to work.
- Keep comments attached to the displayed article and its original database ID.

## Capabilities

### New Capabilities

### Modified Capabilities

- `deploy-platform-blog-example`: preference-aware published Blog list and detail, a stable neutral URL, and preserved comments and legacy links.
- `portal-content-rendering`: distinguish an explicitly localized detail route from a neutral route whose application chooses its published-content fallback.

## Impact

The standalone blog, its Gateway page registration and browser MF binding, the app guide and the local deployed experience. The content MF exposes the article SDK's existing ID lookup. No Core API or data migration is required.
