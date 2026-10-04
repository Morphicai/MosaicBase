# Spec Delta

## ADDED Requirements

### Requirement: 动态供应商方式目录
已部署适配器 SHALL 能在明确声明的 Driver 与交互模式范围内消费供应商动态方式目录，无需平台维护第三方品牌枚举。目录 SHALL 提供稳定唯一标识及显示元数据；动态声明 SHALL NOT 授权任意 Driver 或改变已配对的身份源。

#### Scenario: 新增常用社交方式
- **WHEN** 受信供应商开放符合声明协议的新方式
- **THEN** 管理员可发现、导入、发布，SDK 可按 connectionKey 精确选择

#### Scenario: 不在部署范围的协议
- **WHEN** 目录包含未声明的模式或重复非法标识
- **THEN** 拒绝该目录，不创建可执行路径
