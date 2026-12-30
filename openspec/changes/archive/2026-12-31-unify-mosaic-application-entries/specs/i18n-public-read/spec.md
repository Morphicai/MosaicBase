## MODIFIED Requirements

### Requirement: client-sdk 消费

词条运行 SDK SHALL 通过 Shell 解析全局内置 `mosaic.i18n`，保留 `load(namespace, locale)` 扁平词条 map、`t(namespace, key, locale)`、`clearCache()` 和 namespace/locale 隔离的有期限内存缓存。内部类型/构建包不得成为失败时的静默回退。官方升级不得要求改变业务能力名。现有公开接口、源文回退、响应校验和应用提示保持。

#### Scenario: 缓存
- **WHEN** 同 namespace/locale 在缓存有效期内连续 load 两次
- **THEN** 第二次不发起 HTTP 请求，调用方仍得到该语言词条 map

#### Scenario: 真实平台更新
- **WHEN** 后台修改测试 namespace 的英文词条，后续 SSR 请求或 CSR 清缓存后读取
- **THEN** 生效 MF 调用真实公开接口并显示新词条，不返回原型夹具或旧已完成响应

#### Scenario: 替换词条实现
- **WHEN** 可信平台发行升级 `mosaic.i18n`，消费者按刷新或重启规则启动
- **THEN** 原 `load(namespace, locale)` 调用执行新版本；缺失导出或加载错误如实返回

### Requirement: 可配置文案可读取指定语言的词条

`mosaic.i18n` 的 Browser 和 Node 能力 SHALL 支持以命名空间批量读取指定语言的公开译文，并为命中的键返回实际译文语言。指定语言读取 SHALL 将缺失或空白译文视为缺失。缓存 SHALL 按站点来源、命名空间、语言和读取模式隔离，公开读取和显式刷新仍适用限频。

#### Scenario: 读取由消费方选择默认语言的词条

- **WHEN** 一个应用请求名称在法语中缺译、在应用默认英语和中文都有值的公开词条
- **THEN** 指定语言读取标明法语缺失，应用可选择英语，并得到英语译文及 `en-US` 来源
- **AND** 现有 `load` 与 `t` 仍按原命名空间回退规则返回结果

#### Scenario: 多个显示位置读取同一语言

- **WHEN** 同一页面的多个控件要求读取相同命名空间和语言
- **THEN** 读取可合并为同一个批次，同一命名空间的读取结果可在各控件间复用
- **AND** 加载失败和不存在的词条可区分，失败请求无法写入成功缓存
