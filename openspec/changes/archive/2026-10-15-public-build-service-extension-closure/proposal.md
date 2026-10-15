# Proposal

## Why

服务治理与限定身份嵌入已有实现和旧验收，当前需以同一版本补齐编辑/回滚、错误恢复和SDK真实子应用证据。当前服务编辑器允许64字key而Core上限50，请求无超时和同步互斥，轮询可能覆盖新状态或保留旧语言错误；嵌入初次取身份/HTML也缺浏览器侧有界恢复。

## What Changes

- 服务登记/发现/编辑采用真实key边界，提交锁输入/互斥，错误保留并重试，显示当前语言的结果。
- 轮询只更新当前有效快照，恢复后清除故障；健康、manifest和安装保持独立状态，Gateway配置回滚实际恢复路由。
- 身份/HTML加载与续期有界、失败可恢复，保持既有窗口/来源核验、服务限定身份、Cookie剥离和第三方sandbox。
- 用真实独立服务、Core/Gateway和当前SDK验证登记/安装恢复/manifest审批/回滚/下线、动态权限菜单、子应用CRUD、主题/语言/续期及只读/跨scope拒绝。

## Capabilities

### Modified Capabilities

- `service-ops-workspace`: 规范边界、写/轮询恢复与实际路由回滚验收。
- `admin-embed-protocol`: 初始加载/身份失败的有界恢复与当前独立扩展示例验证。
- `gateway-service-communication`: 共享HTTP网关阻止平台私有Cookie进入子服务及上游覆盖平台会话。

## Impact

后台服务编辑/状态、嵌入宿主、相关BFF/SDK/Gateway测试和当前指南。复用现有注册/授权/安装/自省，不新增模块loader或恢复延期业务。示例内存数据仍明确非生产持久化；C端独立应用与Skill按后续阶段开展。
