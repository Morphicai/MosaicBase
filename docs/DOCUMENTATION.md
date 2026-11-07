# Documentation governance

## Division of work

| Type | Location | How it is maintained |
| --- | --- | --- |
| Project entry and platform structure | README (English), zh-CN/README (Chinese navigation), ARCHITECTURE | Keep them slim and link the current guides; the English README is the complete source of truth, zh-CN/README is the Chinese navigation guide (positioning snapshot, quick start, development entry) and is never a section-by-section translation; factual changes go to the English version first, and the operational steps reachable from the Chinese entry are updated too |
| Release requirements and overall task progress | docs/PUBLIC_BUILD_REQUIREMENTS | The single place that maintains this release's task package status, dependencies and evidence/commit/archive links; task descriptions define scope and acceptance |
| Current integration, interface and runtime notes | docs, package READMEs/docs | Updated with the implementation; no iteration logs are appended |
| Normative behavior contracts | openspec/specs | Checked against the current implementation, keeping verifiable scenarios |
| Changes currently in flight | openspec/changes, non-archive directories | proposal/design/specs/tasks; genuinely unfinished items stay unchecked |
| Cross-module todos and deferred work | TASKS | Index only; detailed lists are reused from the corresponding change |
| Completed delivery records | openspec/changes/archive | Archived after the normative specifications are synced |
| Acceptance, research, reviews and historical progress | docs/history (the [mosaic-doc](https://github.com/Morphicai/mosaic-doc) submodule) | Append-only: once deposited, content is never rewritten; new archives go into the submodule, and after committing and pushing there the main repository gitlink is updated |
| Retired or superseded unfinished plans | docs/history/retired-changes | Original checkboxes are kept, nothing is called "all done", and old deltas are not synced automatically |
| Early tooling implementation plans | docs/history/legacy-specs | Original task checkboxes and metadata are kept; current execution uses OpenSpec |
| Notes next to the legacy console source | packages/optimus-ui | Explains retained code only; explicitly scoped to the legacy console, never a guide for current defaults, styling or deployment |
| Brand design research | packages/brand/design | Frozen exploration material; current brand conventions are maintained only in docs/BRAND.md |

ROADMAP describes phases, dependencies and goals; TASKS keeps only current open questions and
indexes. Completion records go to the archive so progress is never maintained in several places.

Archive repository convention: `docs/history` is a git submodule of
[mosaic-doc](https://github.com/Morphicai/mosaic-doc) (private). After cloning, run
`git submodule update --init` before the documentation checks; archive deposits go into the
submodule and never into the main repository worktree.

**Language policy (final).** English is the canonical language of all public documentation. The
English README holds the complete content (positioning, capabilities, differentiation, the
deploy→extend loop, status and limits); zh-CN/README.md is the Chinese navigation guide — quick
start and development entry only, never an equal-weight translation, with deep links pointing at the
matching English sections. Every deep guide on the public path (docs/ guides, deploy, examples,
package READMEs, the app-development skill) is maintained in English as a restructure, not a
sentence-by-sentence translation. Documents that are allowed to stay Chinese: docs/public-build/**,
docs/PUBLIC_BUILD_REQUIREMENTS.md, docs/PLATFORM_CAPABILITY_REQUIREMENTS.md, docs/AUTH_ACCEPTANCE.md,
the legacy console docs under packages/optimus-ui, source-adjacent notes of the deferred business
packages and retained modules, and openspec/changes plus openspec/specs in full; when the English
navigation links to one of them it is marked (Chinese). Frozen Chinese originals live in
docs/history. ROADMAP and TASKS are maintained in English from this change onwards — status updates
are written in English. The old temporary policy ("deep reference docs are maintained in Simplified
Chinese and translated progressively") is retired; nothing is machine-translated silently.

Release requirements are maintained as the overall task status entry per user request; they do not
accumulate per-session work logs. Task descriptions do not maintain status or implementation
checkboxes on their own — technical designs and concrete execution lists are created as independent
OpenSpec changes when a task starts. After a change closes, the master table is updated with links to
the real acceptance, commits and archive; documentation work never counts as feature completion.

## External documentation quality

- README first explains what a user can do, then provides installation, SDK/extension and
  contribution entry points; limits and the support matrix are stated, and new users are never
  required to read the Public Build process records first.
- The current product name is Mosaic Base; technical identifiers follow real exports and commands,
  and a naming migration that is not finished is never presented as an installable package.
- Installation commands use the real repository and build entry points; public npm, image mirrors,
  tags and demos are only promised once they actually exist. Preparing a local configuration must
  not depend on maintainer-private notes.
- Current guides never keep default generic passwords, machine-private paths, credential values or
  test verification-code bypasses. Internal acceptance examples state their permissions, data scope
  and preconditions.
- Source publication and version release are checked separately per the
  [release guide](RELEASING.md). An open-source alpha may defer features explicitly, but the public
  scope must actually work as its documentation describes — documentation completeness never
  substitutes for feature and security acceptance.

## Updating and archiving

1. Read the corresponding implementation, its callers and the normative specification before
   changing a current guide. Interface changes update in-repository consumers, examples and tests
   together; no aliases for old interfaces are added.
2. When a change completes, check its tasks and acceptance scope first, then sync and archive in
   dependency/implementation order so an old delta never overrides a later convention.
3. When all tasks are complete and the normative specifications can be synced, run
   `openspec archive <name> --yes`. Planning artifacts alone, deferred tasks or fixtures never mean
   the real capability has been accepted.
4. When an old plan stops or is superseded, move it to the historical plan area and state the
   replacement and the real remaining work. Never check off unfinished items, and never write future
   requirements as already-implemented specifications.
5. Current guides never keep the accounts of the day, temporary source keys, test counts,
   troubleshooting logs or stale "to be implemented" states. Necessary historical evidence is
   archived; duplicated content is deleted outright — Git keeps the history.
6. When a document moves, fix relative links, explicit references in source/docs and the current
   entry points. No old-path placeholders or compatibility copies. Historical code paths are traced
   against their own Git baseline and are never dressed up as current files.
7. Birdview's historical maps/activities and their version bindings are never rewritten. Current
   instructions link to the documentation index; historical records only prove the scope of their
   time and never gain today's validity automatically.

## Acceptance records

Record the real date, the code/configuration scope, the real request or fixture, and the result and
its impact. Cloud authorizations, SMS/email deliveries and payment callbacks that were never
executed are listed separately. Secret values, passwords, tokens and cookies never enter
documentation; deployment configuration uses protected environments or the management interface.

## Checks

```sh
pnpm check:docs
pnpm check:packages
node --test scripts/check-docs.test.mjs
node --test scripts/check-package-names.test.mjs
openspec list
openspec validate --specs --strict
git diff --check
```

The reference check covers current Markdown/HTML guides, package-level and source-adjacent Markdown,
examples, the application skill, normative specifications and in-flight changes; it validates local
links and anchors, HTML assets, reference-style links and non-portable file links. The zero-dependency
[documentation CI](../.github/workflows/documentation.yml) runs the checks and regression tests on
pull requests and pushes to main.

The history area, brand design research and historical diagrams keep their version semantics: not
every source reference they made at the time has to exist in the current worktree, but links from
archive entry points and current guides to them must still be valid. When an original path is needed,
trace it through the Git baseline and the archive index — never modify frozen content to fake current
validity. The check does not verify external websites, semantic correctness, business
implementation or real vendor acceptance.
