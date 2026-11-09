# Design

## 已定案(用户裁定,2026-11-08)

1. 新包名 `@mosaic-base/zone-content`(内置内容与演示);
2. assetPrefix 取 `/blog-static`(与 zone-marketing 取 `/products-static` 同约定:一应用多命名空间时取主根的资产伴生前缀,其余根的伴生行闲置无害);
3. 演示收拢本次并入(壳内 design-system-demo/examples/auth-modal-demo/debug-login + zone-activity → zone-content);`mosaic-notes` 保留独立(第三方接入教学范本);
4. sitemap = 默认站单一出口 + zone 自报片段(本次先把注册根列入,片段机制随后并入 portal-content-rendering);
5. `@mosaic-base/reference-site` → `@mosaic-base/default-site`,目录 `packages/mosaic-site` → `packages/default-site`;`@mosaic-base/shell-example` → `@mosaic-base/shell-consumer-example`,目录 `examples/mosaic-shell` → `examples/shell-consumer`;"Shell" 一词专属 `@mosaic-base/shell`。

## 合并形态

- 以 zone-blog 为基底 `git mv` 成 `packages/zone-content`,zone-docs 页面集(`app/docs/**`、`components/docs/**`、测试)与壳内演示页迁入;zone-activity 迁入 `activity/`(URL 从 `/activity` 起,报名接口 `/activity/api/signup` 与 manifest 声明一致,改为全路径路由自洽)。
- 路由共存靠布局隔离:blog 走 `/:locale`(Header+Footer)、docs 走 `/docs`(Header 无 Footer)、演示与 activity 走 `(demo)` 路由组;proxy 合一(bare `/blog` 307 + 全路径语言交接)。
- 注册行按既有约定重整:身份行 `zone-content` 承载 `/:locale/blog/*`,分发行 blog-plain/preview/docs + 演示 5 行(menuTitle 空 = 仅分发不进导航,含 `/activity/*`);`zone-marketing` 4 行不动。pattern 原样、URL 不变。
- 种子 `service_ops_tables.sql` 移除 `zone-activity` 行(与 blog/docs/marketing 同口径:zone 不进默认种子,参考组合注册)。

## 依赖方向(合并后不变)

Portal → Core(注册表/Gateway)→ zone 应用;默认站兜底;`@mosaic-base/shell` 库被各应用内嵌;portal 对 `@mosaic-base/default-site` 的内嵌 resolve 串随改名更新(`MOSAIC_SITE_URL` 语义不变)。

## 边界(明确不做)

- 不动 `@mosaic-base/shell`、site-kit、Core Gateway 机制、MF 能力契约与 producer 名;
- 不动 `zone-marketing`(留可选并入位)、`optimus-ui`(波 C);`agent-service` 原为挂起,已随 release 删减整体移除;
- 不做目录级 `optimus-*` 改名(NAMING.md 既定:独立迁移);
- docs/history 冻结不改;openspec/changes/split-c-end-business 的历史叙述不回写。
