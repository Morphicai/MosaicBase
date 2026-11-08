# Proposal

## Why

C 端页面集(博客、文档、营销页)今天以 app-router 目录编译在 `@mosaic-base/reference-site` 同一应用里,导航硬编码(`packages/mosaic-site/src/lib/primary-nav.ts:10`),部署者无法按需取舍——"不是所有业务都需要博客或文档"。已定组合裁决:拆分的可选业务走独立镜像,marketing/参考页属于 Mosaic 自己的业务同样迁出;基座收敛为通用 C 端壳。页面挂载需要一条数据驱动的通道,而不是编译期焊接。

## What Changes

- **通用 C 端基座(壳)成形**:`@mosaic-base/reference-site` 瘦身为壳——布局/设计系统、全局导航、auth/profile、空态/404、能力取数、命名空间分发;不再内置任何内容页面集。
- **路由注册制代理升级**:`pathPrefix`(单段前缀)升级为 `pathPattern`(静态段 / `:param` / 结尾 `*` 通配),匹配按具体度优先级裁决;`/*` 不设特殊类别,效果靠多条目组合;首页 = `/` 精确条目或壳兜底内容驱动渲染器。
- **壳保留路由清单单源**:保留前缀从 3 个(`/api /auth /embed`)升级为壳路由清单(补 `/profile` 等壳路由),注册永不抢走;外部约定 callback(`/auth/**`)由清单保障。
- **业务接入协议**:一行注册(manifest 声明 pattern/scope/target,管理员裁决)+ 一个独立镜像 + 可选自有数据;启停 = 数据变更(注册行 + 启用位),零重编译。
- **可选业务镜像**:blog、docs、marketing(产品/用例/定价等营销页,Mosaic 自有业务)迁出为独立镜像,各自 SSR/SEO 自治;第三方业务(orders/store/CRM…)按同一协议接入。
- **全局导航数据化**:壳导航项来自注册/组合数据并随启停联动(替换硬编码 primaryNav)。
- **管理台**:pattern 输入、遮蔽警告、试配工具(输入 URL 展示命中链)。

## Capabilities

### New Capabilities

- `c-end-page-namespace`: C 端页面命名空间的注册(pathPattern)、匹配优先级与通配语义、壳保留路由清单、未注册请求的壳兜底、通用基座边界与业务接入协议。

### Modified Capabilities

- `portal-content-rendering`: 「通用品牌与固定导航」要求——壳全局导航从"应用固定维护"改为"注册/组合数据驱动、随业务启停联动";业务应用内部导航与页脚仍由应用维护。语言前缀 URL 等既有行为不变。

## Impact

- `packages/optimus-next`(portal):分发内核由 `startsWith` 前缀匹配升级为 pattern 匹配 + 优先级(`src/server.ts` 分发段)。
- `packages/optimus-api`(Core):`service-registry` 的 `pathPrefix` 字段与校验(`PREFIX_RE`/`RESERVED_PREFIXES`)升级为 `pathPattern` 与壳路由清单;旧值兼容折算。
- `packages/mosaic-site`:瘦身为壳;`app/[locale]/blog`、`app/docs/**`、`products/use-cases/pricing/components` 等营销页迁出;`primaryNav` 改数据驱动。
- `packages/mosaic-admin`:服务管理表单 pattern 输入、遮蔽警告、试配工具。
- `packages/client-sdk` / `packages/shell`:content MF(`mosaic_i18n` 单产物)随页面迁出收敛,能力取数契约(4 能力名)不变。
- 镜像与组合:新增 blog/docs/marketing 业务镜像构建 target 与 examples 叠加;双组合(带/不带可选业务)验收。
- `config/permissions.registry.json`、port-allocation:业务命名空间归各自业务(随波 C 清理)。
