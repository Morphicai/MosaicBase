## MODIFIED Requirements

### Requirement: client-sdk 消费

`@mosaic-base/client-sdk` SHALL 提供 `I18nSDK.load(namespace, locale)`，带按
namespace+locale 的内存缓存。

#### Scenario: 缓存
- **WHEN** 同 namespace+locale 连续 load 两次
- **THEN** 第二次不发起 HTTP 请求
