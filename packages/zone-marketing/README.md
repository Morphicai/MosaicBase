# @mosaic-base/zone-marketing

这是旧官网的兼容站点，不由日常 C 端开发入口启动。产品和案例的维护入口已迁到
[mosaic-site](https://github.com/Morphicai/mosaic-site)；旧定价和组件展示不属于新官网。

可选业务 zone:营销页集(产品 / 用例 / 定价 / 组件展示)。Mosaic 自有业务,从参考站壳(`@mosaic-base/default-site`)迁出的独立 Next 应用,页面通过服务目录注册的 `pathPattern` 由 Portal 分发——属于参考组合示例,不进默认最小组合。

## 注册契约

四条命名空间,四个 `pathPattern`,同一 `baseUrl`,在管理台 `POST /system/services` 逐行登记:

```jsonc
{
  "key": "zone-marketing-products",
  "name": "Products page (zone)",
  "baseUrl": "http://localhost:8112",
  "healthPath": "/api/health",
  "entryType": "zone",
  "pathPattern": "/products/*",
  "scope": "marketing-products",
  "menuTitle": "Products",
  "enabled": true
}
// 其余三行同形,差异只有 key / pathPattern / scope / menuTitle:
//   zone-marketing-use-cases   /use-cases/*   marketing-use-cases   Use cases
//   zone-marketing-pricing     /pricing/*     marketing-pricing     Pricing
//   zone-marketing-components  /components/*  marketing-components  Components
```

汇总清单见 [examples/zone-businesses/README.md](../../examples/zone-businesses/README.md)。四行可以独立启停:停用 `zone-marketing-pricing` 后 `/pricing/**` 落壳 404,其余营销页不受影响。

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `MOSAIC_API_URL` | 是 | Core(mosaic-core)基址,如 `http://localhost:8084/api` |
| `MOSAIC_SERVICE_KEY` | 是 | 本服务身份标识(如 `zone-marketing`) |
| `MOSAIC_SERVICE_IDENTITY_SECRET` 或 `MOSAIC_SERVICE_IDENTITY_SECRET_FILE` | 是 | 服务身份密钥(值不入库、不进文档) |
| `MOSAIC_APP_ID` | 是 | shell bootstrap 的应用标识(如 `zone-marketing`) |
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

pnpm --filter @mosaic-base/zone-marketing dev   # http://localhost:8112
```

单独直启只适合页面渲染调试:动态文案(DynamicText 等)经页面源站的 `/api` 装配,完整链路要经 Portal(8086)并按上文注册。镜像构建见 [Dockerfile](Dockerfile)(构建上下文为仓库根目录)。

## 内容边界

- 页面集:`src/app/{products,use-cases,pricing,components}/**`。注意 `src/app/components/` 是"组件展示"**页面**,与 `src/components/`(组件目录)不是一回事。
- 专属组件:`src/components/marketing/**`(Hero/FeatureGrid/StatsSection/CTASection);设计系统组件在 `@mosaic-base/site-kit/ui`。
- 营销页无语言前缀。设计系统、认证和 OSS 的旧演示页不属于这个应用。
