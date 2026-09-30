# Spec Delta

## Purpose

让管理员了解实际供应商实例内的认证方式、平台执行能力及有效检查，并在供应商配置变化时更新安全状态；发现、导入和项目发布分开处理，避免未授权开放或因检查失败丢失身份。

## ADDED Requirements

### Requirement: Normalized method discovery
系统 SHALL 提供统一方法目录，包含稳定方法键、kind、interaction、上游状态、执行支持情况、观测时间与发现完整性；未知方法和权限不足 SHALL 明确显示。

#### Scenario: Unsupported upstream method
- **WHEN** 供应商开启 Microsoft 但平台未部署该认证能力
- **THEN** 管理台可看到该方法及不支持原因，C 端不能开始该方式

### Requirement: Idempotent selective import
方法导入 SHALL 由管理员明确选择，按实例和稳定方法键幂等创建／复用 Connection；新发现的方法 SHALL NOT 自动对项目发布。

#### Scenario: Repeat import
- **WHEN** 管理员再次导入已存在的上游方法
- **THEN** 系统复用原 Connection ID，不创建重复身份源

### Requirement: Versioned capability checks
检查 SHALL 分开报告本地配置、上游配置和真实试登录，并绑定能力、配置指纹、时间与有效期；影响登录的配置变化 SHALL 使旧成功失效。

#### Scenario: Secret rotation
- **WHEN** 实例或 Connection 轮换影响认证的凭据
- **THEN** 旧检查不能证明新配置可发布

### Requirement: Reconciliation preserves identities
系统 SHALL 支持手动与定时重新发现，明确关闭方法时停止其新认证；失败、部分目录和 unknown SHALL NOT 删除既有用户、身份或擅自改写本地开关。

#### Scenario: Partial discovery
- **WHEN** 重新发现只返回部分方法或因授权失败中止
- **THEN** 原身份与 Connection 保留，后台显示范围和原因，不将未返回方法认定为删除
