# Design

## Context

Setup 保持简洁，本变更只处理下一板块。现有 user/me 已有安全投影，changePassword 有旧密码校验；资料编辑仍依赖管理他人权限，JWT只有id。

## Decisions

1. 自助资料只接受 fullName/email/phoneNum，id/type/status/角色/凭据不能写入；底层按登录id更新。管理账号和C端账号仍分离。
2. 用单个 credential_version 整数字段绑定管理员凭据。改密时更新哈希/盐并原子递增版本；管理员JWT及短期嵌入JWT携带版本。所有管理员守卫与自省检查当前版本，旧会话不增加兼容分支。
3. 改密成功清除当前BFF Cookie并要求登录；普通退出只清当前浏览器Cookie，帮助如实说明。受控CLI密码重置同步递增版本；管理重置完整交互由下一用户板块收口。
4. UI用官方shadcn表单/Card/Alert/Button，静态文案放中英文JSON。帮助提供已实现功能的入口与凭据恢复说明，不加入未开放业务。

## Risks / Trade-offs

版本化迁移保留账号和内容，已有开发会话需要重新登录。业务服务的自省本地缓存可延迟感知撤销，要求即时行为的验收关闭缓存；平台API实时检查。独立验收库用于所有写操作。
