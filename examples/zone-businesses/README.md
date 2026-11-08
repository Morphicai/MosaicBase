# 可选业务 zone:注册清单

`packages/zone-blog`、`packages/zone-docs`、`packages/zone-marketing` 是从 C 端壳迁出的三个可选业务镜像。它们**不进默认种子**(`packages/optimus-api/db/service_ops_tables.sql` 不预置这些行):部署者按需取舍,启用 = 在管理台登记注册行并启用,停用 = 停用注册行——启停都是数据变更,零重编译。

页面命名空间契约(具体度优先级、通配语义、壳保留路由清单)见 OpenSpec change `split-c-end-business` 的 c-end-page-namespace 规格。下表是三个镜像的全部注册行;每行一次 `POST /system/services`(管理台"服务治理 → 服务目录"),`baseUrl` 都指向对应镜像实例(本地开发端口见各包 README)。

| key | pathPattern | scope | menuTitle | 镜像 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `zone-blog` | `/:locale/blog/*` | `blog` | Blog | zone-blog | 语言前缀内容页 |
| `zone-blog-plain` | `/blog/*` | `blog-plain` | — | zone-blog | 无前缀入口,应用内 307 到默认语言前缀 |
| `zone-blog-preview` | `/:locale/preview/*` | `blog-preview` | — | zone-blog | CMS 草稿预览(需经 Portal 可达时登记;是否进默认组合待双组合验收确认) |
| `zone-docs` | `/docs/*` | `docs` | Docs | zone-docs | 文档,双语走 `?locale=` |
| `zone-marketing-products` | `/products/*` | `marketing-products` | Products | zone-marketing | 营销页 |
| `zone-marketing-use-cases` | `/use-cases/*` | `marketing-use-cases` | Use cases | zone-marketing | 营销页 |
| `zone-marketing-pricing` | `/pricing/*` | `marketing-pricing` | Pricing | zone-marketing | 营销页 |
| `zone-marketing-components` | `/components/*` | `marketing-components` | Components | zone-marketing | 组件展示页 |

注册行示例(`zone-blog` 那行):

```jsonc
{
  "key": "zone-blog",
  "name": "Blog (zone)",
  "baseUrl": "http://localhost:8108",
  "healthPath": "/api/health",
  "entryType": "zone",
  "pathPattern": "/:locale/blog/*",
  "scope": "blog",
  "menuTitle": "Blog",
  "enabled": true
}
```

约束:

- `pathPattern` 全域唯一(同形也会被拒绝,参数仅按位置计);`/api`、`/auth`、`/embed`、`/profile` 是壳保留路由,注册被拒绝、分发永不被抢。
- `entryType:"zone"` 时 `pathPattern` 必填;`healthPath:"/api/health"` 是各包自带的进程存活探针。
- 同一镜像的多行注册共用 `baseUrl`,按行独立启停:停用 `zone-marketing-pricing` 只影响 `/pricing/**`。
- 全局导航由注册数据驱动(命名空间根 + menuTitle/产品文案),随注册行启停联动。
- 各镜像的 `public/optimus-manifest.json` 自声明 `entryType` 与主 pattern(协议 v1,`/.well-known/optimus-manifest`);实际生效的仍是管理台登记值,manifest 拉取不回写。

本地端口(见 `config/port-allocation.json`):zone-blog 8108、zone-docs 8110、zone-marketing 8112。
