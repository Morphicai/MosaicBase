# 管理员会话撤销与临时口令改密

## Why

当前后台退出仅清除Cookie；随机临时口令重置虽会撤销旧身份，但没有过期和受限首次改密。需要区分浏览器退出、服务端会话撤销与全设备退出，并让恢复凭据仅完成恢复流程。

## What Changes

- **BREAKING** 管理JWT绑定独立服务端会话ID；退出当前会话真实撤销，全部退出沿用credentialVersion失效机制。
- 临时口令有明确期限，登录只建立受限改密会话；改密后撤销恢复身份并获得正常会话。
- 统一守卫、刷新、自省、WS及嵌入委托校验会话状态；普通缓存不存认证状态，默认无Redis。
- 不改造C端Realm会话模型、不抽离Auth Core、不新增认证供应商、邮件/SMS或设备管理大界面。

## Capabilities

### New Capabilities

无；扩展现有业务规范，避免建立重复能力。

### Modified Capabilities

- `admin-browser-session`：服务端撤销、受限改密及恢复凭据期限。

## Impact

UserService/UserEntity、共享认证守卫与自省/WS/embed、AtomicAuthState、Admin登录/改密/退出、SQLite恢复CLI及测试；秘密不得回显或持久化到浏览器。

调研依据、顺序与非目标见[总方案](../../../../docs/history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md)。实施结果与限制见[验证记录](verification.md)，完成范围见[任务清单](tasks.md)。
