<!-- birdview:mode:start -->
Birdview mode: on-demand
Birdview foundation: on
For every authorized coding task, even when the Birdview skill is not activated: read related implementations, callers and applicable design decisions before editing. Resolve questions from source; ask only about material unresolved choices. Keep changes focused and avoid abstractions without concrete benefit. For bug fixes, establish reproduction or concrete failure evidence; favor tests of observable behavior. Verify the original request and report actual checks and limitations honestly. When coordinating with other agents, inspect existing shared task records, record time, base commit and scope there, and clear only your own temporary claims on completion.
These foundation rules do not require reading the skill, creating a map or activity records, starting an architecture review, or requesting approval for routine authorized work. Follow the host's instruction precedence and explicit user directions. The mode below controls the architecture-map workflow only.
Use the Birdview skill only when the user explicitly invokes it through the host skill selector, names Birdview, or asks to see an architecture/change map before editing (for example: 改前先看图). Ordinary coding or feature-planning requests do not activate Birdview.
When active, first inspect existing project maps and report the reusable path or checked locations and why a new map is needed. Follow the skill to validate/reuse the map, preview it, and declare affected modules before editing.
After displaying the map and concrete change plan, wait for user confirmation before implementation. Preparing map and plan artifacts is allowed beforehand. Reuse confirmation of the same displayed plan; confirm material scope changes. Auto mode is not approval. Honor an explicit task-specific waiver.
Planning alone does not authorize code edits or fabricated activity. A one-task request overrides this mode for that task without changing this block. If the skill is unavailable, report it rather than claim its workflow ran.
This is agent guidance, not a filesystem write interceptor. Preserve all instructions outside this managed block.
<!-- birdview:mode:end -->

## Interface rules during active development

The project has not launched. APIs, SDKs and component interfaces under development carry no backward-compatibility promise. When changing an interface, update the in-repo callers, documentation and tests in the same change, and delete endpoints, aliases and delegation layers that exist only for legacy call forms. Do not add compatibility code for hypothetical external consumers. Data migrations, keys and identity security keep their own constraints. Stable interfaces and the compatibility policy are decided before launch.

## Development test-data rules

The project has not launched, and historical test data carries no compatibility requirement. A model change may clear the affected module's old test data and rebuild the current test baseline. Do not add backfills, legacy-name conversions or runtime compatibility branches to keep old test configurations, accounts or sessions working. Scope every cleanup by module, use the existing database schema management mechanisms, and record the actual impact.

## Documentation governance

The documentation entry point is `docs/README.md`; maintenance rules live in `docs/DOCUMENTATION.md`. Guides do not accrue iteration logs; TASKS indexes only open and deferred work. A completed change syncs to the main specs and is then archived; superseded or stopped plans keep their original open facts. Historical acceptance records and Birdview version records are not evidence of current capability. When moving a document, fix the current references and do not create old-path placeholders. Run `pnpm check:docs` after interface or documentation changes.
