# Why

后台当前每次登录要求识别图片，视觉体验差，且验证码仅在进程内保存、开发环境直接绕过。使用者选择无需识图的勾选或计算验证，需要真实服务端保护和默认无 Redis 的部署方式。

# What Changes

- 正常登录仅账号密码；15 分钟窗口内同一账号累计三次失败后要求 ALTCHA 计算证明。
- 服务端限制登录及挑战请求频率；挑战五分钟过期、绑定账号、原子单次使用，状态沿用认证状态存储。
- 管理后台中英文、键盘、移动端与主题支持；移除图片验证码及测试直通，迁移仓库内调用方。
- **BREAKING**: 删除 `GET /api/captcha/img` 和 Admin `GET /api/captcha`，登录移除 `captchaId/verifyCode`，改用可选 `altcha` 证明和结构化保护反馈。

# Capabilities

## New Capabilities

- `admin-login-protection`: 自适应登录保护、计算证明、限流和状态持久化。

## Modified Capabilities

- `admin-browser-session`: 浏览器会话支持服务端决定的计算验证。
- `cms-self-hosted-runtime`: 生产安装验收采用真实账号密码及按需计算验证。

# Impact

Core 用户登录模块、认证状态存储调用、Admin BFF/表单、旧控制台登录和 CLI、验收脚本及安装文档。新增 MIT 的 altcha/altcha-lib 依赖；无需新表、Redis、外部服务或部署密钥。
