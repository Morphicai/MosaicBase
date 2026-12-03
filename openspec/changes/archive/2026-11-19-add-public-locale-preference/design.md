# Design

## Context

`SiteService.get()` 已提供启用语言。现有 `site.config.getConfig()` 无参数读取站点默认文案和启用列表；显式指定语言时，返回值的 `language` 代表实际返回的品牌文案语言，缺文案时会回退。默认站目前用它作为界面语言，浏览器还会无参数重读一次。Portal 已透传同源 `/api/*`、应用页面请求和公开 Cookie；路由分发已与语言解耦。`i18n.messages` 已支持显式语言，部署博客的文章和评论归属由路由语言决定。

## Goals / Non-Goals

**Goals:** Core 统一判定语言；同页应用共享状态；独立应用在下一次同源请求取得偏好；默认站与部署博客提供可复验的样例。

**Non-Goals:** 不做账户或跨域偏好同步、打开的多个标签页实时同步、URL 本地化、词条 API 改版或自动翻译。默认站界面当前重点验证中英文；站点启用更多语言不意味着已有界面资源或业务内容都翻译完成。后台界面语言独立。

## Decisions

### D1. 对 Cookie 和浏览器提示使用同一套解析规则

Core 解析器输入启用语言、`mosaic_locale` 和浏览器语言列表，不使用站点默认文案语言来推导访客偏好。按权重降序、同权重原顺序遍历有效的浏览器语言项；损坏项和通配符不是语言候选，`q=0` 保留作浏览器匹配的排除项，语言标签大小写无关。每项先尝试完整匹配；裸语言可匹配同语言的已启用变体（`en` 优先 `en-US`，`zh` 优先 `zh-CN`，其余取启用列表的首个相符项）。显式指定地区或书写体系的项没有精确匹配时尝试下一项，避免把繁体中文请求自动换成简体中文。第三步才固定回退 `en-US`。例如：

```ts
function resolveLocale({ selected, browserLanguages, enabled }) {
  if (enabled.includes(selected)) return snapshot(selected, 'preference', enabled)
  const matched = matchBrowserLanguages(browserLanguages, enabled)
  if (matched) return snapshot(matched, 'browser', enabled)
  return snapshot('en-US', 'fallback', enabled)
}
// snapshot: { locale, fallbackLocale: 'en-US', supportedLocales, source }
```

Node 宿主每次请求从 Core GET 读取一次公开快照，仅转发已提取的语言 Cookie 和浏览器的 `Accept-Language`，应用不需要额外的 `site.config` 映射来协商语言。浏览器有首屏快照时直接继承，纯客户端冷启动从同源 GET 读取，复用浏览器原生请求头。整个过程不保存 Cookie。`localStorage` 无法在独立应用的 SSR 中读取，偏好无需账户表或新的语言 Header。

### D2. 集中保存偏好，由 Core 校验

`GET /api/public/locale` 返回公开快照；`PUT` 接受严格的 `{ locale }`，成功后由同一个 Core 接口写入 Cookie 并返回 `source: 'preference'`。沿用公开 API 的成功响应包装；语言无效或未启用返回 400，写入来源缺失或不同源返回 403，配置不可用返回 503；均不得设置偏好 Cookie。浏览器通过页面宿主持有的同源传输请求，显式使用 `credentials: 'same-origin'`。`PUT` 比较 `Origin` 和与 Portal 一致的受信公开来源（含 scheme、host 和 port），不以转发头或可编辑品牌 URL 推导允许来源。本地体验使用配置的 canonical origin；保留页面对回环别名的处理。两种接口都使用 `Cache-Control: no-store`。

```ts
async function putLocale(request) {
  assertOrigin(request, configuredPortalOrigin)
  const { locale } = parseLocaleUpdate(request.body)
  const enabled = await site.enabledLanguages()
  assertEnabled(locale, enabled)
  setCookie('mosaic_locale', locale, {
    path: '/', httpOnly: true, sameSite: 'lax', secure: isHttpsPortal,
    // Cookie header Max-Age=31536000 (Express maxAge uses milliseconds).
    maxAge: 365 * 24 * 60 * 60 * 1000, // no Domain: host only
  })
  return ok(snapshot(locale, 'preference', enabled))
}
```

沿用 Portal 到 Core 的代理及现有保留的 `public` 命名空间。对页面和业务 API 继续按现有规则转发请求 Cookie；过滤业务上游试图返回的同名 `Set-Cookie`，不影响业务自己的 Cookie。偏好可由匿名访客设置；它只是公开展示数据，不能参与登录、授权或评论归属判定。

### D3. MF 提供契约，宿主管理状态和生命周期

通过现有应用映射装配 `platform.locale`。宿主通过 `capabilityOptions` 向选定实现提供语言状态：浏览器同一页面复用宿主持有的状态、传输和写入队列，Node 使用每次请求的独立只读快照。状态不放在 MF 模块顶层，不随认证变化或 Shell 重建而丢失，也不使用按账户分区的 `platform.storage`。整页导航走 Cookie。首屏只序列化公开快照，需要按访客变化的 HTML 和框架首屏数据均为 `private, no-store`。

```ts
// SSR: pass the read-only request snapshot into the Node host and serialize it.
const initialLocale = await resolveRequestLocale(request)
const nodeShell = await startRequestShell({ initialLocale })
const preference = await nodeShell.getSdk('platform.locale')
render(preference.getLocale(), { initialLocale })

// Browser: init the host with initialLocale before starting its Shell(s).
const shell = await startBrowserShell({ initialLocale })
const locale = await shell.getSdk('platform.locale')
const stop = locale.subscribe(next => refreshMyUI(next))
await locale.setLocale('zh-CN') // enqueue PUT; publish only validated success
stop()
```

写入串行化，避免并发写入使 Cookie 最终值和界面状态分叉。即使 `setLocale()` 的参数等于当前自动选择，也要执行写入；已保存同值时不用重复通知。Shell 不替业务自动刷新页面；默认站首版保存成功后刷新同一地址，子应用可订阅后只加载需要的文案。若无法读取语言配置，首页和 404 保留可读的英文内容及空的可选列表，不把错误缓存为空配置。建议启用 `en-US` 才能为业务提供英文 SSR；未启用时壳仍用内置英文，调用方按自身数据规则降级。现有站点设置继续允许调整启用列表。

### D4. 默认站和独立应用显式消费

默认站布局、可翻译界面（包括首页、个人中心、404 和界面错误提示）、导航文案共用每次请求的语言快照；`<html lang>` 标记实际界面语言，偏好与界面资源分别表示。品牌用 `site.config.getConfig(locale)`；语言未启用时按已有品牌降级读取，品牌的 `language`/`copyMissing` 仅描述品牌文案。站点元信息沿用站点配置及其文案回退，应用固定 URL 和 PWA 入口保持中性。首页 `content.dynamic` 词条继续使用原内容契约。认证面板内部文案不在本次范围。

部署博客首版通过 Node Shell 映射读取偏好，用 `mosaic-blog` 词条命名空间展示评论界面。按文本或属性上下文转义后台词条，评论区标注实际界面语言，博客登录弹窗自己的状态提示可读评论区语言。独立部署保留原有文章、登录与审核链路；显式路由不改变偏好，评论写入仍使用文章语言。同页共享与反向设置用专项浏览器夹具覆盖。

```ts
const preference = await shell.getSdk('platform.locale')
const messages = await shell.getSdk('i18n.messages')
const articleLocale = params.locale ?? preference.getLocale()
const commentUiLocale = preference.getLocale()
const article = await articles.getBySlug(params.slug, articleLocale)
const copy = await messages.load('mosaic-blog', commentUiLocale)
// Merge missing keys with application copy; on load failure, show local copy and allow retry.
// A locale change reloads the relevant dictionary; discard older, superseded responses.
```

后台仍维护英中词条。现有 `load(namespace, locale)`、`t(namespace, key, locale)`、`refresh(namespace, locale)` 和 TTL 保持；缺译文的 `zh-CN` 源文回退与浏览器协商的英文兜底相互独立。应用需要新的后台词条时可刷新当前命名空间，不需要变更翻译 SDK，也不要求清空其他语言缓存。

## Risks / Trade-offs

- 同一 URL 可以返回多个语言版本 → 所有按访客语言变化的 SSR 响应不使用共享缓存，包括没有 Cookie 的首次访问；词条仍可按命名空间和显式语言缓存。
- 站点品牌回退，以及快速切换时旧请求晚到 → 偏好状态独立于品牌；异步消费只应用当前选择对应的最新响应。
- 已有应用未接入，或不在同一 Portal 来源 → 继续由该应用决定文案和内容。同源独立页面下一次请求继承 Cookie；没有跨域传播。

## Migration Plan

1. 发布 Core/公开契约和 Shell provider。默认组合覆盖新安装；存量默认站与博客走现有模块配置和按修订号更新应用映射，保留其他绑定和禁用状态。未补绑时应用保留原有可用界面。验证空卷启动与保留数据卷升级。
2. 更新默认站和独立博客，使用当前启用语言验证 SSR 与真实词条读取。应用指南记录 `en-US` 作为英文业务兜底的部署前提。
3. 无数据或会话迁移。回滚先恢复应用版本，再回退 provider 和端点；旧版本忽略 `mosaic_locale`，不必删除访客 Cookie。
