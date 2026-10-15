# Third-party notices

The root [MIT license](LICENSE), copyright 2026 Morphix, covers this repository's owned source. It does not replace the licenses of dependencies, copied components, assets or separately distributed container components.

- The app-local shadcn components retain [their original notice](packages/mosaic-admin/src/components/ui/LICENSE.md) and [vendor license](packages/mosaic-admin/vendor/SHADCN_LICENSE.md). These notices are not relabeled as Morphix's own work.
- Runtime dependencies retain the copyright and license files supplied in their installed packages. The container packaging produces `runtime-packages.json` for each image; use the package metadata and notices for that exact image when preparing a distribution. A workspace-wide dependency count does not describe one runtime image.
- Application images also contain `third-party/notices.json` and a corresponding `third-party/notices/` directory collected from those exact installed packages. This preserves legal texts and the supplied README/package metadata when Next's standalone file tracing would otherwise omit them. An upstream package without a separate license file is not relabeled with Morphix's root license.
- The spreadsheet adapter and SheetJS Community Edition retain their Apache-2.0 notices; the pinned SheetJS artifact comes from its official distribution CDN. Nodemailer retains its MIT-0 notice. These upstream licenses are distinct from this repository's owned-source MIT license.
- The default Compose builds a cache image from Redis 7.4.11, updating its Alpine packages and running as the upstream `redis` user. Redis 7.4 is offered under RSALv2/SSPLv1, rather than this repository's MIT license, as described in the [Redis licensing table](https://redis.io/legal/licenses/). This repository does not relicense Redis or claim that its restrictions disappear in a self-hosted distribution.
- The verbatim [Redis 7.4.11 license](licenses/redis-7.4.11/LICENSE.txt) and its source/checksum are retained in `licenses/redis-7.4.11/` in the repository and application/cache images.
- The Node/Alpine base image, native libraries and other container packages have their own upstream notices. Keep those notices when redistributing images.
- Optional cloud services and retired business examples are not part of a blanket MIT claim about their upstream SDKs or services. Configure and assess them separately when they are actually used.

The root license uses the [standard MIT template](https://choosealicense.com/licenses/mit/). Product identity is Mosaic Base; the platform's copyright holder is Morphix. Deployment-specific site branding is managed by the deployment owner. This does not imply an official Morphix-operated service or endorsement of a fork.
