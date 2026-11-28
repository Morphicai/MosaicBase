# Verification

The standard Compose configuration contains Core, Admin and Portal; adding the Content overlay adds only `zone-content`. The Content production image contains public Blog, compatibility Blog/preview and health routes. Its route manifest does not contain Docs, demos or activity. The legacy profile can still build the previous route set; the separate Docs profile builds from the official application's source directory.

In the isolated Core, Admin, Portal and Content acceptance run:

- Before install, `/blog` and `/docs` returned 404. The installer refused a competing Blog registration, an unready instance and a legacy Docs owner without modifying their registrations. Healthy installation was repeatable.
- The Portal/Gateway served Next assets and browser MF entry points; the asset entry did not serve HTML pages, including during Blog disablement. Normal and compatibility pages and previews closed on disable. The default navigation and sitemap followed the registration, and restart/reinstall preserved manual disablement.
- Public HTML included only the published versions in the selected category. Search and pagination excluded a newly created child category. Translation kept the same URL and browser document. A failed localized read retained the previous article and a retry recovered. An absent translation showed the published source, and withdrawing its anchor made the URL unavailable.
- The real Admin editor published a draft and the Blog served it. Signed preview served the intended snapshot while invalid and mismatched tokens failed. With no preview route, the editor showed a configuration message and retained its own preview and publish actions.
- The official Docs application used its own identity and no platform internal directory secret. The browser exercised the bilingual navigation and search. Its SDK examples compiled and ran against the isolated Core using the official app mapping.

The existing custom `mosaic-blog` passed the separate Portal/SDK acceptance with 11 passes and 10 unrelated optional checks skipped. Coverage included independent registration, addresses and translations, SDK login, comments and moderation. No running site was switched: the local experience site's custom Blog and its data remain in place, and no existing Docs host or registration was redeployed.

Reproduce the isolated run with [the acceptance script](../../../scripts/content-blog-acceptance.mjs). The [install guide](../../../packages/zone-content/README.md) and [official Docs handoff](../../../examples/mosaic-official-docs/README.md) cover deployment and ownership.
