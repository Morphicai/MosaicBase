# i18n-public-read Specification

## Purpose

为客户端公开读取 namespace 的目标语言键值并实施限频和回退规则，使业务使用稳定的多语言接口而不直接访问管理端翻译数据。

## Requirements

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

### Requirement: client-sdk 消费
词条运行 SDK SHALL 通过 Shell 解析全局内置 `i18n.messages`，保留 `load(namespace, locale)` 扁平词条 map、`t(namespace, key, locale)`、`clearCache()` 和 namespace/locale 隔离的有期限内存缓存。内部类型/构建包不得成为失败时的静默回退。官方升级不得要求改变业务能力名。现有公开接口、源文回退、响应校验和应用提示保持。

#### Scenario: 缓存
- **WHEN** 同 namespace/locale 在缓存有效期内连续 load 两次
- **THEN** 第二次不发起 HTTP 请求，调用方仍得到该语言词条 map

#### Scenario: 真实平台更新
- **WHEN** 后台修改测试 namespace 的英文词条，后续 SSR 请求或 CSR 清缓存后读取
- **THEN** 生效 MF 调用真实公开接口并显示新词条，不返回原型夹具或旧已完成响应

#### Scenario: 替换词条实现
- **WHEN** 可信平台发行升级 `i18n.messages`，消费者按刷新或重启规则启动
- **THEN** 原 `load(namespace, locale)` 调用执行新版本；缺失导出或加载错误如实返回

### Requirement: SDK 缓存与 C 端示例

业务 SDK SHALL 提供 namespace/locale 隔离的有期限缓存、清缓存入口和响应校验。Portal SHALL 使用 SDK 展示少量后台词条并提供 API、键约定、缓存及回退的文档页。

#### Scenario: 文案更新
- **WHEN** 后台更新词条，SDK 缓存到期或清除
- **THEN** 下一次读取和对应 C 端位置显示新值

#### Scenario: 并发语言
- **WHEN** 同时读取中文和英文
- **THEN** 文案不串语言，失败时应用内置文案仍可使用

### Requirement: 空白源文不作为公开文案

公开读取 SHALL 跳过仅由空白组成的译文。目标语言及该键适用的所有回退语言均无有效文本时，响应 SHALL 省略该键。

#### Scenario: 两种文案都为空
- **WHEN** 一个键的目标译文及其适用的回退译文均为空白或缺失
- **THEN** 响应省略该键，应用可显示内置兜底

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

### Requirement: MF读取保留缓存与语言正确性
词条MF SHALL 保留当前SDK的响应信封/namespace/locale校验、有期限缓存、在途请求处理和清缓存语义。加载失败与API读取失败 SHALL 分别反馈，不将错误缓存为成功空map；应用显示内置文案 SHALL 不被记录为远程读取成功。

#### Scenario: 快速切换与清理在途请求
- **WHEN** 中文请求较慢，用户切到英文并清缓存重新读取
- **THEN** 旧响应不覆盖当前语言或污染清理后的缓存，新请求实际执行

### Requirement: 显式刷新取得当前词条

所选词条MF SDK SHALL 提供指定namespace/locale的显式刷新，跳过该key旧缓存和在途复用；TTL、源文回退与现有load/t/clearCache语义保持，失败不得伪装为空成功。

#### Scenario: 旧请求晚到
- **WHEN** 刷新开始前的旧请求在刷新新结果之后完成
- **THEN** 新缓存与界面不被旧响应覆盖，语言和namespace不串用

#### Scenario: 后台更新后的两种消费
- **WHEN** 后台保存词条后发起新的SSR请求，并在CSR显式刷新
- **THEN** 两处读取实际新值；不声称其他未刷新应用的缓存已经即时失效

### Requirement: 公开站点词条随 Setup 初始化

Setup SHALL store English and Simplified Chinese public navigation and content UI messages in the editable `portal` namespace. The public site SHALL use the full requested language, configured site default and English defaults. Setup retries SHALL preserve existing entries.

#### Scenario: Start from an empty database

- **WHEN** an operator completes Setup before configuring translations manually
- **THEN** the public site can render bilingual navigation and content UI and the operator can edit these entries from the translation workspace

### Requirement: 可配置文案可读取指定语言的词条

`i18n.messages` 的 Browser 和 Node 能力 SHALL 支持以命名空间批量读取指定语言的公开译文，并为命中的键返回实际译文语言。指定语言读取 SHALL 将缺失或空白译文视为缺失。缓存 SHALL 按站点来源、命名空间、语言和读取模式隔离，公开读取和显式刷新仍适用限频。

#### Scenario: 读取由消费方选择默认语言的词条

- **WHEN** 一个应用请求名称在法语中缺译、在应用默认英语和中文都有值的公开词条
- **THEN** 指定语言读取标明法语缺失，应用可选择英语，并得到英语译文及 `en-US` 来源
- **AND** 现有 `load` 与 `t` 仍按原命名空间回退规则返回结果

#### Scenario: 多个显示位置读取同一语言

- **WHEN** 同一页面的多个控件要求读取相同命名空间和语言
- **THEN** 读取可合并为同一个批次，同一命名空间的读取结果可在各控件间复用
- **AND** 加载失败和不存在的词条可区分，失败请求无法写入成功缓存
