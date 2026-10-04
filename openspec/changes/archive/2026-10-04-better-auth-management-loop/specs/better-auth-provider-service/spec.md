# Spec Delta

## ADDED Requirements

### Requirement: 精确本次方式的 OIDC 证明
精确方式登录 SHALL 使用标准 Code/PKCE/nonce 与供应商签名结果。声明 SHALL 来自本次实际认证会话，平台 SHALL 核验所选方式与版本。提示参数、历史已关联账号或未签名 UI 通知 SHALL NOT 作为证明。

#### Scenario: 用户选择 Google
- **WHEN** SDK 以精确 connectionKey 选择 Google 且实际完成该方式
- **THEN** 平台核验同一事务的已签名方式声明，并按供应商稳定 subject 归属 userId 与 Session

#### Scenario: 错误方式或配置变化
- **WHEN** 用户实际使用另一方式、结果缺少当前证明或设置已改变
- **THEN** 拒绝签发平台会话，不静默切换到其它登录方式

### Requirement: 默认供应商配置
已配对且检查通过的 Better Auth SHALL 能作为默认 Realm 的默认供应商。自动初始化 SHALL 使用显式部署配置且幂等，不硬编码秘密或覆盖管理员已经选择的默认路径。

#### Scenario: 首次接入
- **WHEN** 服务端显式提供默认 Better Auth 部署配置且检查成功
- **THEN** 平台创建来源和默认发布路径，可在现有后台继续管理

#### Scenario: 初始化重试
- **WHEN** 初始化重试或管理员已选择默认路径
- **THEN** 不产生重复来源、不覆盖已选择默认或重建用户
