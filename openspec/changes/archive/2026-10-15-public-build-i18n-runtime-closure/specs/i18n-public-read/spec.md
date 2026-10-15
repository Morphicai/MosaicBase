# Spec Delta

## ADDED Requirements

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
