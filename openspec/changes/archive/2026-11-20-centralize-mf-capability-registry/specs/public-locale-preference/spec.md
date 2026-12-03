# Spec Delta

## ADDED Requirements

### Requirement: Shell 通过全局目录提供共享的语言 SDK
浏览器 SHALL 通过 Shell 按全局内置 ID `platform.locale` 使用 `getLocale()`、`getSupportedLocales()`、`setLocale(locale)`、`subscribe(listener)`。同一页面的应用 SHALL 共享宿主语言状态；写入成功才通知订阅者，失败保留原值。服务端同名能力提供按请求的只读状态。应用 SHALL 能取消订阅，语言偏好不依赖登录。

#### Scenario: 子应用设置后 Shell 同步更新
- **WHEN** 同一页面内的子应用成功保存另一种启用语言
- **THEN** 默认站切换入口和其他订阅者读到同一新值；下一次同源请求可读取该选择

#### Scenario: 保存失败仍可重试
- **WHEN** 保存接口拒绝选择或请求失败
- **THEN** SDK 返回失败，不发布新语言；调用方仍可使用原语言并重试

#### Scenario: 独立应用直接消费语言能力
- **WHEN** 新应用传入自己的语言宿主上下文，并请求 `platform.locale`
- **THEN** 直接从全局目录取得对应运行端的内置语言 SDK，不需要管理员为该应用补绑

## REMOVED Requirements

### Requirement: Shell 提供共享的语言 SDK
**Reason**: 共享语言 SDK 改由全局目录交付，不需要为应用补绑或保留缺少旧映射时的兼容分支。
**Migration**: 消费代码按全局 ID 请求语言 SDK；不迁移旧 MF 数据。
