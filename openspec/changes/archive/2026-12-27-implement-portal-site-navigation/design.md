# Design

## Context

[多站点导航与统一登录实施方案](../../../../docs/public-build/PORTAL_MULTI_SITE_AUTH_DESIGN_REPORT.html) 已确定分层和时序。现有服务目录负责入口，Portal 域名版本负责发布，主站来自部署。

## Goals / Non-Goals

用户可在配置域名间导航，按站点授权登录并继续业务。无需自定义 URL 协议、全局拦截或共享父域 Cookie。旧地址不自动迁移。

## Decisions

1. 域名配置在页面挂载上保存可选 preferred。发布、回滚与预览核对唯一性、完整原前缀及实际匹配。服务申请不能设置首选。冲突时先撤销旧首选，过渡期间使用主站。
2. Core 对逻辑路径做批量解析，先匹配原入口，再用同一份路由规则反向校验公开地址。浏览器和 SSR 使用同一服务，输出普通 href。当前挂载只在该挂载内重写。CMS 人工项明确选择入口，存稳定入口标识与原逻辑路径，发布后重新匹配，不能因路径易主串到新应用。
3. 主站与映射站点分离会话。Core 复用用户登录及身份策略，用独立签发方、精确回调、授权码和 PKCE 建立站点会话。签名上下文和服务身份自省覆盖站点、授权版本、Realm、应用、方法和受众。
4. 业务方保留资源授权和事务恢复。Commerce 按批准的交易 Origin 校验写入与支付，旧付款尝试绑定原地址。旧公开文档的临时重定向独立启用，默认关闭。

## Risks / Trade-offs

地址读取用 no-store 与每请求批处理，避免版本切换后继续生成旧链接。失效时只可回到仍归同一入口的主站。站点身份授权独立撤销，回滚不恢复旧凭证。先用普通应用证实隔离，再切交易入口，避免购物和登录绕圈。

## P0 接入

在「服务管理 → 域名映射」中为默认应用或显式页面挂载选择「全站首选入口」。先预览，再按当前版本发布。每个入口只能选一个完整挂载。切换域名时，先取消原首选并发布，再选择新首选。停用一个域名或取消首选后，新链接回到有效的主站原入口。

未保存过菜单的主站使用已登记入口自动生成导航。已保存的人工菜单在「站点 → 导航菜单」中选择「全站入口」，填主站原路径，例如 /blog。选择「原样打开」会保留当前域路径或指定 HTTPS 地址。映射域自动菜单和 sitemap 保留本域的挂载范围。Header 和 Footer 品牌链接回部署主站。

应用可在服务端或浏览器渲染前调用 Site Kit。服务端传入 Core 的 API 基址，浏览器默认使用同源 /api。挂载信息来自 Gateway 注入的服务端请求头。页面只能传公开逻辑路径，当前允许数字 page、语言 lang 及简单锚点。不要传入认证或支付参数。批量请求最多 50 条。未匹配时返回 null，网络故障由调用方显示不可用状态。

```ts
import { createPortalLinks } from '@mosaic-base/site-kit'
import { apiBaseUrl, readPortalMount } from '@mosaic-base/site-kit/server'

const mosaic = createPortalLinks(apiBaseUrl())
const [home, article] = await mosaic.urls(['/', '/blog/42'])
const mount = readPortalMount(requestHeaders)
const localArticle = mount && await mosaic.currentUrl('/blog/42', mount)
```

普通导航把非空结果直接放入 href。应用内路径计算仍可使用 mount.href，具体业务链接可能被更细的挂载拦截时使用 currentUrl 或 urls(paths, mount) 校验。SDK 只生成地址，访问请求仍由 Gateway 重新裁决。导航发布不会放开登录、订单或支付能力。
