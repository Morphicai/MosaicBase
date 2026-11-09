# Consolidate C-end apps

## Why

C 端拆分(split-c-end-business 波 2+3)后内置/演示应用过碎:blog、docs、marketing、演示页(design-system-demo/examples/auth-modal-demo/debug-login)、zone-activity 各自成应用,共 5 个 C 端应用 + 若干演示包;命名也混淆——`mosaic-site` 口语叫"壳"与 `@mosaic-base/shell`(运行时库)一词两用,`reference-site` 名不副实(它是平台默认前端,不是参考示例)。

## What changes

- **应用收敛**:`zone-blog` + `zone-docs` + 壳内演示页 + `zone-activity` 合并为一个应用 `@mosaic-base/zone-content`(内置内容与演示);`zone-marketing` 本次不动(已是一应用多命名空间,留可选并入位);`agent-service` 不进组合(原为挂起,已随 release 删减整体移除)。C 端应用 5 → 3。
- **命名归位**:`packages/mosaic-site`(`@mosaic-base/reference-site`)改名为 `packages/default-site`(`@mosaic-base/default-site`,默认站);`examples/mosaic-shell`(`@mosaic-base/shell-example`)改名为 `examples/shell-consumer`(`@mosaic-base/shell-consumer-example`);"Shell" 一词专属 `@mosaic-base/shell` 运行时库;根 CLAUDE.md 过时运行时表修正。
- **sitemap 聚合**:默认站保持单一 sitemap 出口,新增把注册命名空间根列入 sitemap(zone 自报片段机制随后并入 portal-content-rendering)。
- **URL / pathPattern / 能力名全程不变**:注册表 pattern 行原样保留,仅目标收拢与行键整理;`/activity/*` 从独立镜像转为 zone-content 的演示行(仅分发不进导航)。

## Impact

- Affected specs: `c-end-page-namespace`(一应用多命名空间、演示行约定)、`portal-content-rendering`(sitemap 聚合口径)。
- Affected packages: 新建 `packages/zone-content`;删除 `packages/zone-blog`、`packages/zone-docs`、`packages/zone-activity`;改名 `packages/mosaic-site`→`packages/default-site`、`examples/mosaic-shell`→`examples/shell-consumer`;`@mosaic-base/portal` 依赖与内嵌 resolve 串、`config/port-allocation.json`、`db/service_ops_tables.sql` 种子(zone-activity 行移除)、部署脚本与文档同步。
- Not affected: `@mosaic-base/shell`、`@mosaic-base/site-kit`、Core Gateway 机制、MF 能力契约、`mosaic-notes`(教学范本保留独立)、`optimus-ui`(波 C 清理)。
