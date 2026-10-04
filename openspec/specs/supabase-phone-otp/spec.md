# supabase-phone-otp Specification

## Purpose
让已开启 Supabase phone 的项目通过平台 Form 协议完成发送、重新发送与验证短信 OTP，并在可信手机号证明通过后归属平台账号与会话，保持供应商密钥和业务身份边界及多供应商归属一致。

## Requirements

### Requirement: 手机号登录可导入和发布
Supabase phone SHALL 声明部署支持的 form 路径，返回由适配器拥有的手机号／OTP 字段和动作，SHALL 按当前来源与 Realm 的启停、发布规则暴露给 SDK。

#### Scenario: 上游开启手机号
- **WHEN** 已接入来源的 phone 开启且 Driver 已部署
- **THEN** 方法可导入和发布，公开方式包含精确 connectionKey 和 form，不显示适配器暂不支持

### Requirement: 发送验证与重新发送
手机号 OTP SHALL 通过 Supabase 普通认证 API 和公共客户端 Key 完成。发送 SHALL NOT 创建平台用户或 Session；验证号码 SHALL 固定于事务；重发与错误验证 SHALL 有冷却／尝试限制，并使用脱敏错误。

#### Scenario: 正常短信登录
- **WHEN** 用户发送后提交有效验证码
- **THEN** 适配器核验身份，平台完成票据归属和 Cookie Session，OTP 与供应商 token 不回传

#### Scenario: 验证码错误与重发
- **WHEN** 验证码无效或冷却尚未结束
- **THEN** 显示可操作提示，不建立 Session，允许有限重试，重发仍使用事务原号码

#### Scenario: 注册操作
- **WHEN** 上游允许注册且用户显式选择 signup
- **THEN** 发送允许供应商创建账号；普通 signin 不悄悄创建上游新账号

#### Scenario: 手机号缺少国际区号
- **WHEN** 用户提交没有国际区号或其他不符合适配器号码规则的值
- **THEN** 适配器返回说明国际区号要求的表单 notice，不调用短信 API、不创建会话，并允许同事务修正重试；默认 UI 显示适配器字段 help，不自动推断国家区号

### Requirement: 跨方式身份稳定与手机号展示
同一 Integration/Domain 的 Supabase subject SHALL 归属同一平台 userId。手机资料 SHALL 使用安全供应商快照展示；可信手机号别名 SHALL 依据 Domain 配置建立，SHALL NOT 用未验证资料或静默碰撞合并账号。

#### Scenario: 密码后手机号登录
- **WHEN** 密码与 OTP 返回同一 Supabase user.id
- **THEN** 平台 userId 保持一致，资料与 SDK 可展示已验证手机号

#### Scenario: 已有手机号归属冲突
- **WHEN** 当前证明与 Domain 里另一账号的手机号别名碰撞
- **THEN** 要求独立旧账号补证，不静默创建重复手机号别名或转移账号
