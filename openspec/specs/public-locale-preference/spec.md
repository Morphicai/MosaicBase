# public-locale-preference Specification

## Purpose

定义访客在同一 C 端站点中的语言偏好、首次访问的浏览器语言协商，以及服务端与浏览器共享该偏好的方式。默认站和独立业务应用通过同一契约读取偏好，业务应用自行决定内容和路由如何使用它。

## Requirements

### Requirement: 访客语言按显式偏好和浏览器语言解析
系统 SHALL 依次使用 `mosaic_locale` 中仍启用的语言、浏览器可匹配的已启用语言、英文 `en-US`。Core SHALL 依据请求的 `Accept-Language` 协商；SSR 与纯客户端冷启动复用同一读取接口。自动识别 SHALL NOT 写入偏好 Cookie。站点默认文案语言 SHALL NOT 替代访客的英文兜底。

#### Scenario: 手动选择优先于浏览器
- **WHEN** 浏览器首选 `en-US`，且有效 Cookie 为 `zh-CN`
- **THEN** 解析为 `zh-CN`，刷新或进入已接入的同源应用后仍使用该选择。

#### Scenario: 首次访问按浏览器优先顺序匹配
- **WHEN** 未保存偏好，启用 `zh-CN` 与 `en-US`，且请求携带 `ja-JP, zh-CN;q=0.9, en-US;q=0.5`
- **THEN** 解析为 `zh-CN`，响应不设置语言 Cookie；单独发送中性 `en` 时可以匹配启用的 `en-US`。

#### Scenario: 浏览器语言无法匹配
- **WHEN** 没有有效偏好且浏览器语言缺失、无效或均无法匹配已启用列表，站点默认文案为中文
- **THEN** 访客语言为 `en-US`，不是站点的中文文案默认值。

#### Scenario: 浏览器明确排除一个地区变体
- **WHEN** 启用 `fr-FR` 与 `en-US`，浏览器发送 `fr-FR;q=0, fr;q=1, en-US;q=0.5`
- **THEN** 不通过泛语言 `fr` 重选已被排除的 `fr-FR`，协商选择英文。

#### Scenario: 已选语言被停用
- **WHEN** Cookie 中的语言不在站点当前启用列表中
- **THEN** 该值不再生效，按浏览器语言和英文规则重新解析，不把自动结果写进 Cookie。

#### Scenario: 英文未启用或站点配置暂不可用
- **WHEN** 无法读取站点语言配置，或没有有效偏好和浏览器匹配且 `en-US` 未启用
- **THEN** Shell 用内置英文界面降级，不能把未启用或未经核验的语言作为可保存选项。需要语言参数的业务数据按应用策略降级，不把 Shell 的英文兜底当成该语言已启用。

### Requirement: 同源接口保存明确选择
平台 SHALL 提供匿名同源 `GET /api/public/locale`（读取）及 `PUT /api/public/locale`（提交 `{ locale }`）。成功响应 SHALL 返回 `{ locale, fallbackLocale, supportedLocales, source }`；`fallbackLocale` 固定为 `en-US`，`supportedLocales` 为站点当前启用列表，`source` 为 `preference`、`browser` 或 `fallback`。只有来自已配置的 Portal 公开来源且选择已启用语言的成功写入 SHALL 设置 `mosaic_locale`。接口 SHALL 禁止缓存，且 SHALL NOT 修改登录状态或站点配置。

#### Scenario: 匿名访客明确选择当前语言
- **WHEN** 访客尚未保存偏好，浏览器识别出 `en-US`，访客仍显式选择 `en-US`
- **THEN** 写入成功并设置 Cookie，后续请求标记为用户选择，即使浏览器语言改变或访客登录也沿用该选择。

#### Scenario: 拒绝无效或跨源写入
- **WHEN** 请求的语言语法无效、未启用，或请求不来自当前 Portal 来源
- **THEN** 请求失败，响应不设置语言 Cookie，已有偏好不变。

### Requirement: Shell 提供共享的语言 SDK
浏览器 SHALL 通过 `shell.getSdk('platform.locale')` 使用 `getLocale()`、`getSupportedLocales()`、`setLocale(locale)`、`subscribe(listener)`。同一页面的接入应用 SHALL 共享宿主语言状态；写入成功才更新状态和通知订阅者，失败保留原值。服务端同名能力 SHALL 按请求提供只读状态。应用 SHALL 能取消订阅，语言偏好能力 SHALL 不依赖登录。

#### Scenario: 子应用设置后 Shell 同步更新
- **WHEN** 同一页面内的子应用成功保存另一种启用语言
- **THEN** 默认站切换入口和其他订阅者读到同一新值；下一次同源页面请求也可读取该选择。

#### Scenario: 保存失败仍可重试
- **WHEN** 保存接口拒绝新选择或请求失败
- **THEN** SDK 返回失败，不发布新语言，调用方仍可使用原语言并重新提交。

#### Scenario: 存量应用暂未补绑语言能力
- **WHEN** 应用已登记，但升级时尚未配置 `platform.locale`
- **THEN** 原有功能与应用映射保持可用；通过现有模块和应用配置流程补绑后，重启宿主即可使用该能力。

### Requirement: 服务端与浏览器使用同一首屏语言
采用该能力的服务端页面 SHALL 将本次解析出的公开语言状态传给浏览器，浏览器 SHALL 用它启动且不重新协商首屏。序列化状态 SHALL 不包含原始 Cookie 或请求 Header。按访客语言渲染的 HTML 和首屏数据 SHALL 不被跨访客共享缓存；Portal SHALL 不为语言偏好改变页面路径或查询参数。

#### Scenario: 服务端 HTML 与浏览器接续一致
- **WHEN** 访客首次用中文浏览器访问一个已有中文界面且选择跟随访客语言的页面
- **THEN** 原始 HTML 已使用该页面的中文文案，浏览器首次渲染继续使用服务器解析的语言，相同地址无需重定向。

#### Scenario: 不同访客打开相同地址
- **WHEN** 两位访客分别选择中文和英文访问相同地址
- **THEN** 各自获得对应语言的首屏，任何一方的 HTML 或语言状态都不会复用给另一方。

### Requirement: The React site host exposes reactive visitor locale
The React site host SHALL expose a hook backed by the browser locale subscription and initialized with the server snapshot. The default site SHALL update the server-rendered portions of the current route without reloading the browser document.

#### Scenario: React descendants respond to a saved preference
- **WHEN** any component successfully changes the shared visitor locale
- **THEN** subscribed React descendants read the new locale, and the default site updates localized server content while keeping the current document and address.
