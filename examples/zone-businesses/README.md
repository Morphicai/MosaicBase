# 可选业务 zone:注册清单

这是旧镜像的注册参考。[新版 Content](../../packages/zone-content/README.md)只构建内置博客；下表仅用于已有旧实例。Mosaic 官网使用独立应用身份登记 `/docs/*`，未迁移的文档入口保留原镜像和注册。

`packages/zone-content`(内置内容与演示:blog/docs/演示/activity)与 `packages/zone-marketing`(营销页)是从 C 端默认站迁出的可选业务镜像。它们**不进默认种子**(`packages/core/db/service_ops_tables.sql` 不预置这些行):部署者按需取舍,启用 = 在管理台登记注册行并启用,停用 = 停用注册行——启停都是数据变更,零重编译。

页面命名空间契约(具体度优先级、通配语义、壳保留路由清单)见主规格 `c-end-page-namespace`。下表是两个镜像的全部注册行(演示与 activity 行 menuTitle 空 = 仅分发不进导航,随注册行启停下线);每行一次 `POST /system/services`(管理台"服务治理 → 服务目录"),`baseUrl` 都指向对应镜像实例(本地开发端口见各包 README)。**注册行单一来源是 [deploy/runtime/composition.mjs](../../deploy/runtime/composition.mjs) 的 `zoneRows()`**:幂等脚本 [provision.mjs](provision.mjs)(缺失创建/漂移更新/一致不动,可重复执行;凭据只从环境变量读)与 compose 组合声明都从这个函数取行,本表是同一内容的人读版。

旧 Compose 组合见 [docker-compose.zones.yml](../../docker-compose.zones.yml)。须将
`MOSAIC_LEGACY_CONTENT_IMAGE` 设为已保留的旧 Content 镜像；当前源码不能重建该镜像。
`provision.mjs` 只用于显式维护旧实例注册；写入前会检查目标确实是旧 Content。

| key | pathPattern | scope | menuTitle | 镜像 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `zone-content` | `/:locale/blog/*` | `content` | Blog | zone-content | **身份行**(与 `MOSAIC_SERVICE_KEY`/federation owner 同名):语言前缀博客页 |
| `zone-content-blog-plain` | `/blog/*` | `content-blog-plain` | — | zone-content | 无前缀入口,应用内 307 到默认语言前缀 |
| `zone-content-preview` | `/:locale/preview/*` | `content-preview` | — | zone-content | CMS 草稿预览(需经 Portal 可达时登记) |
| `zone-content-docs` | `/docs/*` | `docs-zone` | Docs | zone-content | 文档,双语走 `?locale=`(`docs` 是保留 scope,故用 `docs-zone`) |
| `zone-content-design-demo` | `/design-system-demo` | `design-demo` | — | zone-content | 设计系统演示(仅分发不进导航) |
| `zone-content-examples` | `/examples/*` | `examples-demo` | — | zone-content | 示例页(auth-custom-ui/oss-components) |
| `zone-content-auth-demo` | `/auth-modal-demo` | `auth-demo` | — | zone-content | 登录面板演示 |
| `zone-content-debug-login` | `/debug-login` | `debug-demo` | — | zone-content | 本地调试登录 |
| `zone-content-activity` | `/activity/*` | `activity-demo` | — | zone-content | 活动落地页 + 报名接口 `/activity/api/signup` |
| `zone-marketing` | `/products/*` | `marketing-products` | Products | zone-marketing | 营销页(**身份行**:与镜像 `MOSAIC_SERVICE_KEY`/federation owner 同名) |
| `zone-marketing-use-cases` | `/use-cases/*` | `marketing-use-cases` | Use cases | zone-marketing | 营销页 |
| `zone-marketing-pricing` | `/pricing/*` | `marketing-pricing` | Pricing | zone-marketing | 营销页 |
| `zone-marketing-components` | `/components/*` | `marketing-components` | Components | zone-marketing | 组件展示页 |

多行同镜像的约定(4.2 联测实证):

- **身份行**:镜像的 `MOSAIC_SERVICE_KEY` 与 federation 应用 `ownerServiceKey` 指向同一 key(如 `zone-content`/`zone-marketing`),该 key 占一行(通常承载第一个命名空间);其余命名空间各一行"分发行",共用 `baseUrl`,按行独立启停。
- **演示/内部行**:menuTitle 空 = 仅分发不进导航(demo 与 activity 行);停用注册行即下线,URL 不变。
- **`gatewayTargets.page`**:`{ "serviceKey": "<身份行或自身 key>", "basePath": "<pattern 静态头>" }`。basePath = pattern 首个非静态段之前的连续静态头(`/blog/*` → `/blog`;`/:locale/blog/*` → `""`),Gateway 按 joinPath 重建转发路径——全路径应用(zone-*)令其等于静态头或空,去前缀应用(如 Notes)保持 `""` + 单静态段 pattern。

注册行示例(身份行):

```jsonc
{
  "key": "zone-content",
  "name": "Content and demos (zone)",
  "baseUrl": "http://localhost:8108",
  "healthPath": "/api/health",
  "entryType": "zone",
  "pathPattern": "/:locale/blog/*",
  "scope": "content",
  "menuTitle": "Blog",
  "trustLevel": "first-party",
  "gatewayTargets": { "page": { "serviceKey": "zone-content", "basePath": "" } },
  "enabled": true
}
```

约束:

- `pathPattern` 全域唯一(同形也会被拒绝,参数仅按位置计);`/api`、`/auth`、`/embed`、`/profile` 是壳保留路由,注册被拒绝、分发永不被抢。
- `entryType:"zone"` 时 `pathPattern` 必填;`healthPath:"/api/health"` 是各包自带的进程存活探针。
- 同一镜像的多行注册共用 `baseUrl`,按行独立启停:停用 `zone-marketing-pricing` 只影响 `/pricing/**`;停用 `zone-content-docs` 只影响 `/docs/**`。
- 全局导航由注册数据驱动(命名空间根 + menuTitle/产品文案),随注册行启停联动。
- 各镜像的 `public/mosaic-manifest.json` 自声明 `entryType` 与主 pattern(协议 v1,`/.well-known/mosaic-manifest`);实际生效的仍是管理台登记值,manifest 拉取不回写。

本地端口(见 `config/port-allocation.json`):zone-content 8108、zone-marketing 8112。
