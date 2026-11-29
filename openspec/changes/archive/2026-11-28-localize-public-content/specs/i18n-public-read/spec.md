## MODIFIED Requirements

### Requirement: 公开读接口

系统 SHALL 提供 `GET /api/i18n/:namespace?locale=xx`，支持匿名读取及 IP 限频。接口 SHALL 返回目标语言的扁平词条 map。非 `portal` 命名空间缺译文时使用 `zh-CN`。公开站点的 `portal` 命名空间使用目标语言、站点默认语言及英语，自定义 key 仍可使用 `zh-CN` 源文作为最后回退。无词条的命名空间返回 404。

#### Scenario: 正常读取
- **WHEN** 以 locale=en-US 读取 portal
- **THEN** 英文已填写的键返回英文

#### Scenario: 回退
- **WHEN** 非公开站点词条仅有 `zh-CN` 译文
- **THEN** 缺少英文时返回中文源文

#### Scenario: 未知 namespace
- **WHEN** 读取不存在的 namespace
- **THEN** 返回 404

### Requirement: 空白源文不作为公开文案

公开读取 SHALL 跳过仅由空白组成的译文。目标语言及该键适用的所有回退语言均无有效文本时，响应 SHALL 省略该键。

#### Scenario: 两种文案都为空
- **WHEN** 一个键的目标译文及其适用的回退译文均为空白或缺失
- **THEN** 响应省略该键，应用可显示内置兜底

## ADDED Requirements

### Requirement: 公开站点词条随 Setup 初始化

Setup SHALL store English and Simplified Chinese public navigation and content UI messages in the editable `portal` namespace. The public site SHALL use the full requested language, configured site default and English defaults. Setup retries SHALL preserve existing entries.

#### Scenario: Start from an empty database

- **WHEN** an operator completes Setup before configuring translations manually
- **THEN** the public site can render bilingual navigation and content UI and the operator can edit these entries from the translation workspace
