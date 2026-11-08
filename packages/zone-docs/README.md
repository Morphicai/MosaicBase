# @mosaic-base/zone-docs

可选业务 zone:开发者文档(双语目录 + 搜索 + 页内锚点)。从参考站壳(`@mosaic-base/reference-site`)迁出的独立 Next 应用,页面通过服务目录注册的 `pathPattern` 由 Portal 分发,随时按注册行启停、不重编译。

## 注册契约

在管理台 `POST /system/services` 登记一行:

```jsonc
{
  "key": "zone-docs",
  "name": "Documentation (zone)",
  "baseUrl": "http://localhost:8110",
  "healthPath": "/api/health",
  "entryType": "zone",
  "pathPattern": "/docs/*",
  "scope": "docs",
  "menuTitle": "Docs",
  "enabled": true
}
```

汇总清单见 [examples/zone-businesses/README.md](../../examples/zone-businesses/README.md)。

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `MOSAIC_API_URL` | 是 | Core(optimus-api)基址,如 `http://localhost:8084/api` |
| `MOSAIC_SERVICE_KEY` | 是 | 本服务身份标识(如 `zone-docs`) |
| `MOSAIC_SERVICE_IDENTITY_SECRET` 或 `MOSAIC_SERVICE_IDENTITY_SECRET_FILE` | 是 | 服务身份密钥(值不入库、不进文档) |
| `MOSAIC_APP_ID` | 是 | shell bootstrap 的应用标识(如 `zone-docs`) |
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

pnpm --filter @mosaic-base/zone-docs dev     # http://localhost:8110
pnpm --filter @mosaic-base/zone-docs test    # 文档目录/双语内容/锚点契约测试
```

单独直启只适合页面渲染调试:能力取数经页面源站的 `/api` 装配,完整链路要经 Portal(8086)并按上文注册。镜像构建见 [Dockerfile](Dockerfile)(构建上下文为仓库根目录)。

## 内容边界

- 页面集:`src/app/docs/**`;专属组件 `src/components/docs/**`(目录/搜索/示例代码清单同源)。
- 文档路由**无语言前缀**:双语走 `?locale=zh-CN|en-US`,`src/proxy.ts` 只做请求头交接(`<html lang>` 与 chrome 取数跟随查询参数),没有 301/307 语言规则。
- 页头用 `@mosaic-base/site-kit` 的 Header,页脚与拆分前一致**不渲染**(文档壳自带页内导航)。
