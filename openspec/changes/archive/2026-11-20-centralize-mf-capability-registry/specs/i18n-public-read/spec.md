# Spec Delta

## MODIFIED Requirements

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
