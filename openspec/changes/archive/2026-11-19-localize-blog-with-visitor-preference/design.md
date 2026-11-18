# Design

## Context

The previous release reads the Shell preference for comment copy but uses the language URL for public articles. The public article SDK resolves IDs within a language and returns published translation slugs on detail. Expose its existing `getById` method on `content.articles`; no Core API change is needed. Slugs may repeat across languages on unrelated articles.

## Goals / Non-Goals

Use the shared preference for new public blog pages with only app-level changes. Explicitly localized links and the moderator interface retain their existing behavior. Comment threads remain separate per published article.

## Decisions

- Register a concrete `/blog/*` Zone pointing to the same service with upstream base path `/blog`. Keep the existing parameterized Zone for already shared links; both scopes still require a valid, audience-bound Gateway context.
- List by the shared preference. Neutral detail links carry a public article ID. Resolve that ID against the currently enabled languages, then follow its published peer metadata for the preferred language. If no peer is published, show the original with the actual article language. Do not match a guessed slug across languages.
- Read preference once through the request-scoped Node Shell; ask `i18n.messages` for `blog.*` and `comments.*` keys. Fall back to bundled English or Chinese copy where needed; never make dictionary strings HTML. The browser picker uses the browser `platform.locale` MF and the SSR snapshot, then reloads the current URL after the save.
- Comment submission keeps its language and slug request for the exact published article shown. A validated numeric neutral return ID affects only the post-submit URL, not the target article or its comment thread.

## Risks / Trade-offs

An archived anchor makes a neutral link unavailable rather than using draft or archived records to discover a peer. The public lookup tries enabled candidates only; no extra work is done for an existing ID already in the requested language.

## Migration Plan

Build the content MF with `getById` and the standalone release; add the app's browser locale binding without replacing other bindings; release through the existing Mosaic application and register the concrete Zone. Keep the original service, comment volume and legacy links.
