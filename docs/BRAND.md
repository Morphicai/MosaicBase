# Mosaic Base brand

The public product name is **Mosaic Base**, short name **Mosaic**; the product operates independently. The CMS is the first built-in content application and is not appended to the product name. Morphix Foundation may be used as a shared technical foundation.

Product description: **Self-hosted application platform**. The platform unifies identity, permissions and service integration and ships with content management built in; the native Auth Core as a separate deployment, the full module micro-frontend and the application marketplace follow the roadmap and are not advertised as first-release capabilities.

## Names and deployer branding

Product constants and graphic sources live in the [brand package](../packages/brand/src/index.ts). Owned packages use `@mosaic-base/*` and the root project is `mosaic-base`. The admin package is `@mosaic-base/admin`, Core is `@mosaic-base/core`, Portal is `@mosaic-base/portal`, and the legacy admin is `@mosaic-base/legacy-admin` — source directories keep their real paths.

Site name, logo, description, SEO and language come from the general site configuration; navigation and footer layout are owned by the application. New installs use the default product brand, existing custom configuration is never overwritten automatically, and the website, icons and install manifest prefer the deployer's own settings.

## Naming migration rules

| Layer | Current or target naming | Implementation boundary |
| --- | --- | --- |
| Product display name | Mosaic Base / Mosaic | Already adopted by the product and the default visual brand; remaining copy such as the old loading page follows the [technical naming guide](NAMING.md) |
| Owned packages | `@mosaic-base/*` | Manifests, imports, dependencies, package selectors and lockfiles are already unified; no delegating package under the old scope. Public npm publication is verified separately |
| Root project | `mosaic-base` | The actual `package.json` name; the Git repository and source directories do not change with the package name |
| CLI | target `mosaic` | The CLI package is already `@mosaic-base/cli`, but the current bin and root command are still `optimus`; the command migration closes on its own |
| SDK exports | target `Mosaic` prefix | Package import paths are already changed; the existing Optimus class/factory names remain and migrate together with their callers and examples |
| Environment variables / headers | target `MOSAIC_*` / `x-mosaic-*` | New configuration already uses them; remaining `OPTIMUS_*` and protocol identifiers must migrate along injection, signing, verification and proxy chains |
| Data and identity | tables keep `op_*` | Cookie, service key, audience, issuer, salt and state directories each define their own impact; data and secrets are never reset because a package was renamed |
| Customer-facing foundation | Mosaic Shell | The standalone frontend foundation and MF provider/compositor module name; the project/package is created (`@mosaic-base/shell`). The server-side entry is called Portal / Web Gateway, and the overall product remains Mosaic Base |
| Foundation / retained names | Foundation is separate; Morphix Shell is retained | Morphix Shell is not used as the current product or shell name |

Remaining Optimus locations, target names and the acceptance order are in [package and technical identifiers](NAMING.md). New packages use `@mosaic-base/*` directly, and new configuration and message protocols use the Mosaic short name. When referencing existing interfaces, use the real exports — do not create a delegating layer under the old name. Frozen history keeps its original names and version semantics.

## Logo

The current primary logo is **variant A: a three-block top view — wider on the left, narrower on the right, on a horizontal base**. The two upper blocks are roughly 6:4 in width, and the full base occupies 37.5% of the mark's height. The block composition echoes *Mosaic* and the base echoes *Base*; the graphic does not correspond to the runtime's technical architecture layers.

The website, both admin consoles and browser icons all use variant A. The primary color is solid purple `#7973E8`; light and dark backgrounds use the same outline and primary color, with black and white versions for monochrome print or special backgrounds. The wordmark is `Mosaic Base`, and compact contexts may show `Mosaic`.

The mark is three rounded rectangles on a `512×512` canvas: top-left block `(64,64,224,224)`, top-right block `(304,64,144,224)`, base `(64,304,384,144)`; corner radius 20 everywhere, block gap 16, margin 64 on all sides. The official SVG expresses this as three equivalent closed paths with no gradients, shadows or extra layers, and no stretching or ratio changes.

Geometry and color have a single source of truth: `BRAND_MARK` in the brand package. The site and both admin consoles use the same SVG, and PNG, ICO and install icons are exported from the same geometry. A deployer's own site logo still takes priority.

| Use | Asset |
| --- | --- |
| Official mark | [purple SVG](../packages/brand/assets/mosaic-base-mark.svg), [black SVG](../packages/brand/assets/mosaic-base-mark-black.svg), [white SVG](../packages/brand/assets/mosaic-base-mark-white.svg) |
| Combined wordmark | [light background](../packages/brand/assets/mosaic-base-wordmark.svg), [dark background](../packages/brand/assets/mosaic-base-wordmark-dark.svg) |
| Browser and install icons | [small-size SVG](../packages/brand/assets/mosaic-base-mark-small.svg), [ICO](../packages/brand/assets/mosaic-base.ico), [32px PNG](../packages/brand/assets/mosaic-base-32.png), [192px PNG](../packages/brand/assets/mosaic-base-192.png), [512px PNG](../packages/brand/assets/mosaic-base-512.png) |
| Current visual preview | [brand preview page](../packages/brand/design/preview.html), [preview image](../packages/brand/design/mosaic-base-approved.png) — light/dark backgrounds, black/white versions and actual sizes |

Keep at least one-eighth of the mark's width as clear space around it; exported images already include base padding. At 16px use the mark alone; 24px or larger is recommended for normal interfaces. Every size uses the same variant A geometry with unchanged proportions, and the small-size SVG matches the standard SVG outline. The wordmark SVG keeps its text editable and uses the application's system font stack; convert to outlines only when print output must be pixel-identical across devices.

## Generation and maintenance

```sh
pnpm --filter @mosaic-base/brand build
pnpm --filter @mosaic-base/brand assets
```

The generator exports solid-color and black/white SVGs, the combined wordmark, PNGs and an ICO containing 16/32/48px from `BRAND_MARK`, and it syncs the default icons of the site, the legacy admin and `mosaic-admin` plus the legacy admin manifest's primary color. After changing geometry or color, rebuild the brand package and regenerate the assets — never hand-edit each application's favicon.

Next's default favicon and Apple touch icon come from the public directory and site metadata; there is no separate legacy App Router icon file, so it cannot conflict with deployer brand configuration.

Historical design explorations and the [retained layer-variant snapshot](../packages/brand/design/mosaic-retained-variants/README.md) are kept for traceability and are not the current brand. Official asset generation never overwrites those design directories, and the legacy spacing comparison generator stays isolated from current brand geometry against its saved B2 snapshot.

Logo geometry and technical identifiers are maintained independently: package names are already unified, and the remaining commands, configuration, protocols and identity migrate under the naming boundaries and acceptance rules above.
