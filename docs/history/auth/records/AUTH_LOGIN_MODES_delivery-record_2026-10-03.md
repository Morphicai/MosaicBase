> 历史交付范围；不代表今天所有供应商的就绪状态。

## 6. 数据与现有项目影响

无新增数据库表或身份数据迁移，无测试数据清理。原有来源、绑定、用户与 Session 保留。登录观察缓存升级至当前版本，旧结构通过正常重新检查替换，不提供旧 interaction 字段转换或并行接口。

用户已使用已有 Supabase 账号手工完成真实邮箱密码登录，并访问受保护个人资料；数据库确认 register_source=supabase-password、对应 ExternalIdentity/provider-account 和 active 平台 Session。真实刷新／退出尚未单独手工验收，已由 HTTP fixture 覆盖。Admin Secret Key 不构成普通登录或手工验收条件。

本轮没有实现真实扫码、邮箱 OTP 或 Magic Link；后续供应商可使用 form 或 custom-ui 完成这些能力。

Supabase 手机号短信 OTP 已作为 action form 实现：发送后返回验证码表单、错误后有限重试、重发冷却、验证后完成票据。手机号证明不依赖前端成功通知；同 Integration/Domain/subject 复用既有平台账号，别名冲突要求独立旧账号补证。实现与真实短信验收边界见 [手机号 OTP](AUTH_SUPABASE_PHONE_OTP.md)。
