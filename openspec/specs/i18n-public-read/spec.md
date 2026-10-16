# i18n-public-read Specification

## Purpose

为客户端公开读取 namespace 的目标语言键值并实施限频和回退规则，使业务使用稳定的多语言接口而不直接访问管理端翻译数据。

## Requirements

### Requirement: 公开读接口

系统 SHALL 提供 `GET /api/i18n/:namespace?locale=xx`（匿名 + IP 限频），
返回该 namespace 在目标 locale 下的扁平键值 map；键在目标 locale 缺失时回退
zh-CN；namespace 不存在（无任何键）返回 404。

#### Scenario: 正常读取
- **WHEN** 以 locale=en-US 读取 portal
- **THEN** 返回 { key: 英文文案 } map，已补全的键出英文

#### Scenario: 回退
- **WHEN** 某键只有 zh-CN
- **THEN** en-US 请求中该键返回 zh-CN 文案

#### Scenario: 未知 namespace
- **WHEN** 读取不存在的 namespace
- **THEN** 404

### Requirement: client-sdk 消费

`@mosaic-base/client-sdk` SHALL 提供 `I18nSDK.load(namespace, locale)`，带按
namespace+locale 的内存缓存。

#### Scenario: 缓存
- **WHEN** 同 namespace+locale 连续 load 两次
- **THEN** 第二次不发起 HTTP 请求

### Requirement: SDK 缓存与 C 端示例

业务 SDK SHALL 提供 namespace/locale 隔离的有期限缓存、清缓存入口和响应校验。Portal SHALL 使用 SDK 展示少量后台词条并提供 API、键约定、缓存及回退的文档页。

#### Scenario: 文案更新
- **WHEN** 后台更新词条，SDK 缓存到期或清除
- **THEN** 下一次读取和对应 C 端位置显示新值

#### Scenario: 并发语言
- **WHEN** 同时读取中文和英文
- **THEN** 文案不串语言，失败时应用内置文案仍可使用

### Requirement: 空白源文不作为公开文案
目标译文与zh-CN源文都缺失或仅含空白时，公开读取 SHALL 跳过该键，允许应用使用内置兜底。

#### Scenario: 两种文案都为空
- **WHEN** 目标语言和源文均为空白
- **THEN** 返回messages不含该键，应用不渲染空白占位文案

### Requirement: 独立 SSR 与 CSR 消费案例
文档 SHALL 分别提供真正服务器读取和浏览器匿名读取的案例，说明API基址、命名空间相对key、默认缓存TTL/清理、源文回退和应用内置回退。浏览器语言切换 SHALL 不被旧响应覆盖；后台更新后的后续SSR请求和CSR显式清缓存读取 SHALL 展示当前词条。

#### Scenario: 服务端原始 HTML
- **WHEN** 后台更新演示词条后请求文档
- **THEN** 不执行浏览器脚本也可在SSR区域原始HTML看到当前对应语言值

#### Scenario: 浏览器切换与刷新
- **WHEN** 浏览器切换语言、后台更新后显式刷新
- **THEN** 对应匿名请求实际执行，显示当前选择语言的新值，旧请求不覆盖新选择

#### Scenario: 网络失败
- **WHEN** 公开请求失败或namespace不存在
- **THEN** 应用显示本地兜底并可重试，不把失败缓存成成功空内容

#### Scenario: 清理在途缓存
- **WHEN** 清缓存时旧请求仍在途，随后发起新读取
- **THEN** 旧响应不能污染后续缓存，namespace与locale保持隔离
