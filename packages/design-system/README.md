# Morphix design system

`@optimus/design-system` contains Web UI primitives, semantic CSS tokens and native SVG brand assets for the Morphix Portal and admin. It follows [shadcn/ui](https://ui.shadcn.com/docs) composition with [Radix](https://www.radix-ui.com/primitives/docs/components/dialog) for focus and dialog behavior.

Build with `pnpm --filter @optimus/design-system run build`. Import components from the package and CSS from `@optimus/design-system/styles.css`; configure the host Tailwind scanner to include this package's source. React 19 is the peer baseline. The core Auth SDK remains platform-neutral and does not import this package.

The implementation and usage contract is described in the [design guide](../../docs/public-build/DESIGN_SYSTEM.md). Resource attribution is in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES.md). Font resources are bundled through pinned Fontsource packages; no remote font fetch is required during builds.
