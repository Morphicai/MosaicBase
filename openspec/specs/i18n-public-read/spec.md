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

`@optimus/client-sdk` SHALL 提供 `I18nSDK.load(namespace, locale)`，带按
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
