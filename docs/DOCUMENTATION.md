# Maintaining documentation

Write for the task the reader came to do. Put the shortest working path first, then link to configuration, recovery or implementation details.

| Material | Where it belongs |
| --- | --- |
| What Mosaic Base does and how to start | [README](../README.md) and [Chinese quick start](../zh-CN/README.md) |
| Current instructions and interface reference | [Docs index](README.md), `docs/`, package READMEs and runnable examples |
| Behavior contracts and open changes | [OpenSpec](../openspec/specs) and [active changes](../openspec/changes) |
| Release status and deferred work | [Release requirements](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度), [roadmap](../ROADMAP.md) and [open tasks](../TASKS.md) |
| Delivered changes, research and dated evidence | [OpenSpec archives](../openspec/changes/archive) and [history](history/README.md) |

## Update a guide

1. Check the implementation, relevant spec and actual command. State the supported image, package or source path and what the reader should see.
2. Keep one guide authoritative for each workflow. Other pages should link to it. Preserve useful troubleshooting and explicit provider limits in the reference.
3. Keep the English and Chinese quick starts aligned. English is the default for public reference. Chinese operator and internal planning guides are labeled where the index links to them.
4. Use placeholders for credentials. Maintain release promises against the [release guide](RELEASING.md).

## Keep history separate

Archive completed OpenSpec changes after reconciling tasks, evidence and spec deltas. Keep deferred items visible with their actual status. Preserve old snapshots in their original context. Historical deposits belong to the private [mosaic-doc](https://github.com/Morphicai/mosaic-doc) submodule; initialize it with `git submodule update --init` when your work needs those references.

## Check the result

```sh
pnpm check:docs
pnpm check:packages
node --test scripts/check-docs.test.mjs scripts/check-package-names.test.mjs
openspec validate --specs --strict
git diff --check
```

[Documentation CI](../.github/workflows/documentation.yml) validates local references and anchors. Smoke-test changed install and usage examples separately.
