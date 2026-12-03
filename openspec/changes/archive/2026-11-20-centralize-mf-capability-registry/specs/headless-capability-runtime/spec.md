# Spec Delta

## MODIFIED Requirements

### Requirement: 无头且按需初始化
基础运行机制 SHALL 可在无 UI/DOM 的 Node 环境使用。宿主按代码显式消费全局目录中的能力；未请求的能力不初始化。启动不强制 Auth、默认站点、逐应用模块选择或通用依赖图框架。

#### Scenario: 最小公开应用
- **WHEN** 应用仅请求公开内容和所需基础能力
- **THEN** 可读取内容，没有 Auth 请求，也不要求默认 UI 或为该应用创建后台映射

#### Scenario: 未选择存储
- **WHEN** 应用请求 HTTP 和词条但未提供存储适配器
- **THEN** 仍可启动并读取词条，不加载存储 MF；若随后明确请求承诺必须有存储适配器的能力，返回可识别配置错误
