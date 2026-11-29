## Why

Fresh installations need editable bilingual public navigation and category labels. Operators should be able to enable and translate another site language without rebuilding the public applications.

## What Changes

- Seed English and Simplified Chinese public UI messages and starter category translations through Setup.
- Add optional localized category names and descriptions to category editing and public article projections.
- Read public labels using the full viewer locale and support the site default language as a fallback.

## Capabilities

### Modified Capabilities

- `optional-content-blog` — localized category labels and seeded public content UI.
- `i18n-public-read` — public site dictionary lookup and fallback.

## Impact

Core Setup, Payload and TypeORM category storage, category administration, shared site components, published content pages and acceptance.
