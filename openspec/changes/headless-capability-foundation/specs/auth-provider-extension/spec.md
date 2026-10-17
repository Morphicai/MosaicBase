# Auth Provider MF extension delta

## ADDED Requirements

### Requirement: 受控 Node MF Provider 注册
平台 SHALL 允许部署明确选择的 Node MF 模块提供现有 Provider 契约，通过部署允许范围、导出校验及同一 contract suite 后进入当前认证注册流程。运行 Connection 的输入和数据库字段 SHALL 不触发任意代码下载执行。

#### Scenario: 部署自定义 Provider
- **WHEN** 受控 MF 模块提供符合契约且被选定的 Driver
- **THEN** 该 Driver 能被现有来源/方式流程引用并执行，不要求在 Core 增加供应商品牌分支

#### Scenario: 配置未部署 Driver
- **WHEN** Connection 引用未装配或未允许的 Driver
- **THEN** 对应认证路径不可用，不依据该配置加载任意模块

### Requirement: MF Provider 保持认证准入
MF Provider SHALL 只提供经验证的本次认证结果，继续经过平台事务、账号归属和 Session 流程。加载方式 SHALL 不改变稳定用户标识、既有证明/过期/重放拒绝及来源停用规则；Provider 扩展 SHALL 不被声明为整个 Auth 实现替换。

#### Scenario: 完成真实平台会话
- **WHEN** 用户通过 MF Provider 完成合法认证事务
- **THEN** 平台建立可由当前 AuthSDK 验证及退出的 Session，业务使用平台用户标识

#### Scenario: 无效或敏感认证输出
- **WHEN** Provider 返回过期/重复证明或凭据原文等非法输出
- **THEN** 拒绝身份与会话建立，日志和浏览器响应不泄露敏感输出

#### Scenario: 来源停用
- **WHEN** 管理员停用该认证来源
- **THEN** 新登录被拒绝，既有会话仍按当前显式撤销和账号安全规则处理
