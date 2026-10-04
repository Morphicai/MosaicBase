# Tasks

## 1. Provider
- [x] 1.1 实现 Supabase SMS OTP Driver 与 Form schema，fixture 验证发送／重发／验证、固定号码、注册开关、错误脱敏与 JWT/User/phone 一致性。
- [x] 1.2 注册 Driver 与目录描述，测试 phone 不再主动过滤，可导入／发布且只使用公共 Key。

## 2. Protocol and identity
- [x] 2.1 支持通用 notice/action.availableAt 及显式 signup 的动作型 form，Contract/UI/HTTP 测试验证冷却提示与错误重试不消费事务。
- [x] 2.2 核验当前短信证明并保留 provider-account 归属，HTTP/SQLite 验证同 subject 跨密码／手机复用用户、可信手机号别名唯一、冲突和重放。
- [x] 2.3 补充安全手机号资料投影和 Domain 信任配置，测试 API/SDK/个人资料可展示手机号，不存本地密码或返回 token。

## 3. Acceptance
- [x] 3.1 浏览器与 CLI fixture 完成手机号发送、重试、票据、Session、刷新退出的可复用验收；真实 dev 目录/发布状态只读核查，短信投递由用户手工验收。
- [x] 3.2 更新架构、技术文档及 spec，完成回归构建／测试、spec 校验并提交；保留已有用户／供应商配置。

## 验收记录

- 后端 106、Contract 31、SDK 23、后台 24、CLI 18 项通过；手机号／原邮箱表单／自定义 UI 浏览器脚本与 SSR 通过；API/Next TypeScript、Auth UI 构建、strict spec 校验通过。
- 后台 fixture 已验证公共 Key 检查 → 手机号导入 → Realm 发布，无需试登录。CLI 子进程由实际 Nest/SQLite HTTP fixture 驱动，不发送真实短信。
- 初次交付时 dev 已部署新 Driver、上游 Phone 开启，但默认项目尚未发布手机号；后续用户已手工发布，格式修复验收已确认公开清单返回手机号。未绕过权限写库，真实投递仍需手工接收短信。
- 原用户、来源和凭据保留，无数据库迁移、重置或数据兼容逻辑。四个 dev 服务均返回 HTTP 200。
- 具体命令、职责与验收限制见 `docs/AUTH_SUPABASE_PHONE_OTP.md`。

## 4. 手工反馈：手机号格式提示

- [x] 4.1 未含国际区号的号码由适配器返回可纠正的表单 notice，不调用短信发送、不消费事务；默认 UI 显示 schema.help 并关联输入框的辅助说明，不推断默认国家区号。
- [x] 4.2 Driver／HTTP／浏览器／SSR 验证缺少区号、同事务修正和辅助说明；dev 使用无区号的 fixture 号码验证安全拒绝，更新文档并提交。

格式修复证据：35 项后端测试、手机号浏览器 6 组检查和 SSR 通过；实际 dev 手机号已发布，无区号 fixture 号码返回 form.notice 后取消事务，无短信或 Session。默认 UI 保留可纠正的非敏感输入，密码／OTP 仍清空。日志：`.dev/auth-acceptance/phone-format-*.log`。
