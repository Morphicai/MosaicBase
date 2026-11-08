# @mosaic-base/zone-content

内置内容与演示镜像:博客、文档、设计系统/登录/OSS 演示页、活动落地页合为一个可选业务 zone,以多组注册行挂载(一应用多命名空间),URL 全部不变。

- 博客:`/:locale/blog/*`(语言前缀内容页)+ `/blog/*`(无前缀入口,应用内 307 到默认语言)+ `/:locale/preview/*`(CMS 草稿预览)
- 文档:`/docs/*`(双语走 `?locale=`,有页头无页脚)
- 演示:`/design-system-demo`、`/examples/*`、`/auth-modal-demo`、`/debug-login`(仅分发不进导航)
- 活动:`/activity/*`(落地页 + 报名接口 `/activity/api/signup`,仅分发不进导航)

## 注册契约

多行同镜像:身份行 key 与 `MOSAIC_SERVICE_KEY`/federation `ownerServiceKey` 同名(`zone-content`),承载第一个命名空间;其余命名空间各一行"分发行",共用 `baseUrl`,按行独立启停。`gatewayTargets.page.basePath` = pattern 静态头(`/blog/*` → `/blog`,`/:locale/blog/*` → `""`)。

```jsonc
// 身份行示例(其余分发行见 examples/zone-businesses/README.md)
{
  "key": "zone-content",
  "name": "Content and demos (zone)",
  "baseUrl": "http://localhost:8108",
  "healthPath": "/api/health",
  "entryType": "zone",
  "pathPattern": "/:locale/blog/*",
  "scope": "content",
  "menuTitle": "Blog",
  "gatewayTargets": { "page": { "serviceKey": "zone-content", "basePath": "" } },
  "enabled": true
}
```

约束:

- `pathPattern` 全域唯一;/api、/auth、/embed、/profile 是壳保留路由,注册被拒。
- 演示与 activity 行 menuTitle 空 = 仅分发不进导航;停用注册行即下线。
- 资产前缀取主根伴生 `/blog-static`(一应用多命名空间约定,同 zone-marketing 的 `/products-static`);其余根的伴生行闲置无害。

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `MOSAIC_API_URL` | 是 | 平台 API 地址(经 Gateway 取公开内容) |
| `MOSAIC_SERVICE_KEY` | 是 | 本服务身份标识(如 `zone-content`) |
| `MOSAIC_APP_ID` | 是 | shell bootstrap 的应用标识(如 `zone-content`) |
| `MOSAIC_SERVICE_IDENTITY_SECRET` | 是 | 服务身份密钥(经管理台/CLI 派生) |

## 开发

```sh
pnpm --filter @mosaic-base/zone-content dev   # http://localhost:8108
```

先构建依赖(`@mosaic-base/site-kit` 等),再启动。静态资产经 `/blog-static` 前缀访问(Multi-Zones 资产伴生约定)。
