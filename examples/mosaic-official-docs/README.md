# Legacy Mosaic documentation handoff

The [Mosaic official site repository](https://github.com/Morphicai/mosaic-site) is the maintenance home for the website, product overview, architecture, use cases and public developer docs. It can run independently of this checkout. The migration itself does not change deployment or existing route registrations.

The historical [routes](src/app) and [catalog](src/components/docs) here are a reference for
the old renderer and the Base SDK checks. The current Content source cannot rebuild that
renderer. If an existing instance still serves these pages, keep its previously deployed image.

For a later cutover, verify the new application's pages, assets, both languages, search and any configured live examples before an operator switches existing routes. Keep the legacy host and registrations until then. Use the new application's dedicated identity for live examples; the Default Site uses its own identity, also independently of this application. The compatibility artifact is outside the default and blog-only Compose.
