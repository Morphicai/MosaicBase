# Open-source preparation and version releases

Source can be published with an explicit alpha scope and limitations — completing the whole
roadmap first is not a prerequisite. Publishing the source, running a public demo and shipping an
installable version are three separate acceptances. Overall status is maintained only in the
[overall status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese); this document defines the
reusable check process.

## Before publishing the source

| Check | Done when |
| --- | --- |
| Product entry | The README explains what the product does, its current features, the default combination, install/development entry points and undelivered capabilities — without relying on private notes or old handover docs |
| Install and use | Starting from a clean checkout you are entitled to, the public guides build, complete Setup, log in, publish content and real media, and exercise the applicable API/SDK reads |
| License and assets | Morphix MIT, own package metadata, and third-party component/font/image/container distribution notices are consistent; original third-party licenses are preserved |
| Security material | The candidate source, Git history, artifacts and images are scrubbed; dependency advisories and default runtime reachability are re-checked, with risk handling and limitations recorded |
| Security reporting | The root SECURITY.md provides a working private reporting channel — maintainers configure and verify it before filling it in; never invent a contact address |
| Repository name and clone URLs | The public repository name is decided, and every clone URL in the README, the Chinese README and the guides consistently uses that one name; today's guides still use the legacy `Morphicai/morphixai-cms.git`, which only works through a rename redirect and must be replaced at publish time |
| Documentation consistency | Current guides, SDK examples and normative specs agree, and the check commands pass; history/research/legacy-console material has a clear boundary of use |
| Feedback and contribution | Issue templates, contribution rules and debugging information are usable, and nothing asks reporters to send real passwords, tokens or personal data |

This table is the bar before going public; it does not state that each item is already done.
Repository visibility, the security channel, same-version acceptance and distribution status must
be checked by maintainers against their actual target, and no historical test substitutes for
this run. Never tick an unexecuted row just to satisfy the table.

## Preparing a release candidate

1. Pin the candidate commit, target version and support matrix, and confirm a clean working tree.
   Never publish an acceptance result that refers to a vague "latest source".
2. Install locked dependencies and build the SDKs and applications this round needs. Run targeted
   tests, compile the SDK shared examples and run the documentation checks against real behaviour.
3. Build Core, Portal, Default Site, Admin and the selected optional images (Notes, Redis, …) from the same
   commit; review runtime dependency/license lists, production configuration, non-root volume
   permissions and health semantics.
4. On empty volumes, complete Setup plus a real account/password and challenge-based login, then
   content, media, dictionary and identity operations, anonymous and over-authorization denials,
   and a rebuild with volumes kept — retaining scrubbed evidence for the applicable A-01–A-12.
5. If a public demo is required, verify real domains, TLS, origins, callbacks and demo-data
   boundaries. Operations/admin accounts are never public; per T11 only console screenshots or
   videos are provided.
6. Confirm the OpenSpec changes in this scope are synced and archived, update CHANGELOG with the
   real version contents, and keep every deferred and unverified limitation listed.

Current SDK artifact sources are described in [SDK](SDK.md). Public npm publishing,
cross-architecture images and a stability/compatibility policy may only be written as supported
after they actually ship — a `package.json` entry or a successful build does not establish them.

## Verify internal delivery to an existing app

From a clean checkout with locked dependencies installed, run:

```sh
pnpm install --frozen-lockfile
node scripts/verify-internal-delivery.mjs --out /tmp/mosaic-internal-verification
```

Choose a new output directory outside the checkout or in an ignored output area. The command
builds the host-side acceptance dependency, the [Developer Kit](DEVELOPER_KIT.md), and fresh CMS
and optional blog images. A temporary Compose project with its own ports and empty volumes
completes Setup. The harness generates a disposable Next.js project under the system temporary
directory. That project installs the Kit tarballs with its own lockfile and builds in production
mode. It checks published English and Chinese articles, reference values before and after source
publication, and retained data after Compose recreation. It uses the public content API.

The generated project, tarball copies, lockfile, dependencies and Next.js build stay outside
the checkout. Keep `TMPDIR` outside the Mosaic repository when overriding it.

Keep `verification.json` with the Kit: it records the source commit, package checksums, running
image IDs, selected Browser MF registry and test scope. Use `--browser` when a supported local
browser is installed to include the existing Browser content flow. The default run executes
Node MF reads and checks the Browser registry, but does not run Browser MF code. The command
cleans up the temporary containers, volumes and external consumer; the local images and the
output directory remain available for review.

Use `--rehearsal` to test with uncommitted changes. The output explicitly marks the run as a
local rehearsal. This check does not replace the source-mode, real HTTPS, Multi-Zone,
remote delivery supplier or public release acceptance.

For an existing Next.js host that renders its own pages through MF or forwards Mosaic's Blog,
see the separate [Shell and Multi-Zone acceptance](MF_REGISTRY.md#existing-nextjs-host-and-the-optional-blog).

## Release and post-release checks

With this round's authorization, map the Git tag, release notes, source archive, image tags and
digests, documentation and demo version onto the same candidate. When SDKs are actually published,
verify exports, types and an independent consumer — a workspace link is not enough.

After release, re-verify downloads, image pulls, install docs, the reporting channel and version
information from the public entry points. Without a real tag or image, CHANGELOG stays at
Unreleased: never invent version history or install commands.

## Routine repository checks

```sh
pnpm check:docs
pnpm check:packages
node --test scripts/check-docs.test.mjs
node --test scripts/check-package-names.test.mjs
pnpm check:licenses
pnpm check:ports
openspec validate --specs --strict
git diff --check
```

These cover documentation references, license metadata, port conventions and normative spec
structure. They do not replace a real install, auth-provider runs, media byte checks, dependency
exploitability review or public-network acceptance. Functional checks start from the
[console checklist](public-build/ADMIN_FUNCTION_VERIFICATION.md) (Chinese), the package-level
READMEs and the corresponding OpenSpec change.
