# @mosaic-base/zone-blog

可选业务 zone:博客页面集(列表 + 文章详情 + 草稿预览)。从参考站壳(`@mosaic-base/reference-site`)迁出的独立 Next 应用,页面通过服务目录注册的 `pathPattern` 由 Portal 分发,随时按注册行启停、不重编译。

## 注册契约

页面命名空间是注册制(C 端页面命名空间契约)。本镜像在管理台 `POST /system/services` 登记两行(必须) + 一行(CMS 草稿预览需要):

```jsonc
// 1) 语言前缀内容页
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
// 2) 无前缀入口:应用内 proxy 会 307 到默认语言前缀(bare /blog、/blog/x → /{默认语言}/blog…)
{
  "key": "zone-blog-plain",
  "name": "Blog (zone, unprefixed entry)",
  "baseUrl": "http://localhost:8108",
  "healthPath": "/api/health",
  "entryType": "zone",
  "pathPattern": "/blog/*",
  "scope": "blog-plain",
  "enabled": true
}
// 3)(可选,但 CMS 草稿预览要经 Portal 可达就必须登记)
//    /{lang}/preview/{id}?token=… —— 与已发布页共用 ArticleContent 渲染。
//    不注册时该路径落壳 404;是否进默认组合待 4.2 联测确认。
{
  "key": "zone-blog-preview",
  "name": "Blog draft preview (zone)",
  "baseUrl": "http://localhost:8108",
  "healthPath": "/api/health",
  "entryType": "zone",
  "pathPattern": "/:locale/preview/*",
  "scope": "blog-preview",
  "enabled": true
}
```

两行(三行)的 `baseUrl` 指向同一实例。`pathPattern` 全域唯一,重复会被注册侧拒绝。汇总清单见 [examples/zone-businesses/README.md](../../examples/zone-businesses/README.md)。

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `MOSAIC_API_URL` | 是 | Core(optimus-api)基址,如 `http://localhost:8084/api` |
| `MOSAIC_SERVICE_KEY` | 是 | 本服务身份标识(如 `zone-blog`) |
| `MOSAIC_SERVICE_IDENTITY_SECRET` 或 `MOSAIC_SERVICE_IDENTITY_SECRET_FILE` | 是 | 服务身份密钥(值不入库、不进文档) |
| `MOSAIC_APP_ID` | 是 | shell bootstrap 的应用标识(如 `zone-blog`) |
| `MOSAIC_AUTH_REALM` | 否 | 认证域,缺省 `default-client` |

## 本地启动

```sh
# 仓库根:安装依赖并先构建共享包(site-kit 以 dist 交付)
pnpm install
pnpm --filter @mosaic-base/common build && pnpm --filter @mosaic-base/brand build \
  && pnpm --filter @mosaic-base/permission build && pnpm --filter @mosaic-base/site-contract build \
  && pnpm --filter @mosaic-base/shell build:mf && pnpm --filter @mosaic-base/server-sdk build \
  && pnpm --filter @mosaic-base/auth-sdk build:mf && pnpm --filter @mosaic-base/auth-ui build \
  && pnpm --filter @mosaic-base/client-sdk build:mf && pnpm --filter @mosaic-base/site-kit build

pnpm --filter @mosaic-base/zone-blog dev   # http://localhost:8108
```

单独直启只适合页面渲染调试:能力取数(site.config 等)经页面源站的 `/api` 装配,完整链路要经 Portal(8086)并按上文注册。镜像构建见 [Dockerfile](Dockerfile)(构建上下文为仓库根目录)。

## 内容边界

- 页面集:`src/app/[locale]/blog/**`(列表/详情)、`src/app/[locale]/preview/**`(草稿预览)。
- 专属组件:`src/components/article/**`;共享渲染器(OssImage/RichTextContent)与站头页脚、取数桥在 `@mosaic-base/site-kit`。
- 语言规则:内容页带 `/{语言}/…` 前缀;无前缀 `/blog/**` 由 `src/proxy.ts` 307 到默认语言前缀(临时、不缓存);未启用的语言 404。
