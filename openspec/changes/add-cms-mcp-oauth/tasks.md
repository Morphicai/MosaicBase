# Tasks

## 0. 已验证迁移基线（不等于生产验收）

- [x] 0.1 锁定并接入 `oidc-provider@9.16.0` 与 `@modelcontextprotocol/sdk@1.32.2`
- [x] 0.2 删除旧手写 OAuth code/PKCE/token 状态机与 MCP JSON-RPC method switch
- [x] 0.3 单镜像 SQLite 正向 OAuth + MCP + 内容流程及同容器 restart
- [x] 0.4 Admin/embed token type/audience 签发与校验基础、12 工具注册和实时权限执行链

## 1. N1：数据库与部署合同

- [x] 1.1 用 portable migration 重写 OAuth 表，修正 PostgreSQL timestamp 与三库方言
- [ ] 1.2 SQLite migration up/down/re-up + Core OAuth smoke
- [ ] 1.3 PostgreSQL 15 migration up/down/re-up + Core OAuth smoke
- [ ] 1.4 MySQL 8.0 migration up/down/re-up + Core OAuth smoke
- [ ] 1.5 entity/schema parity 检查，运行保持 `DB_SYNCHRONIZE=false`
- [x] 1.6 Compose/.env.example/部署文档传递 issuer、resource、JWKS path，生产缺失即 fail-fast
- [x] 1.7 多容器 JWKS 独立最小权限卷与备份说明，单镜像继续使用 `/data`
- [x] 1.8 生产过期清理调度、重入保护、grant 清理和失败告警
- [ ] 1.9 clean/no-cache 单镜像与多容器构建验证

## 2. N2：OAuth 协议安全

- [x] 2.1 MCP Bearer verifier 使用 `InvalidTokenError`，无效/admin/embed/refresh/ID/service token 均 401 + challenge
- [x] 2.2 access token 强制 `type=oauth_access`，missing/wrong type 均拒绝
- [x] 2.3 introspection 保留 public-client ownership 并叠加当前 grant/user/client/source 状态
- [x] 2.4 client A/B 交叉 introspection/revocation 负向测试
- [x] 2.5 consume 冲突撤销 grant 并返回 `invalid_grant`，不产生普通 500
- [x] 2.6 真实并发 authorization code exchange 测试：至多一个成功且 grant 撤销
- [x] 2.7 真实并发 refresh/reuse 测试：至多一个轮换且 grant 撤销
- [x] 2.8 rotation 跨模型事务或补偿，故障注入不产生不可解释部分提交
- [x] 2.9 Provider 异步撤销事件捕获 rejection 并告警，不产生 unhandled rejection
- [x] 2.10 AS/PR metadata 的 issuer/resource/scopes 一致且保留 resource-specific scope 语义
- [x] 2.11 DCR 原子配额与受信来源限频，修正 Portal 共享 peer 问题
- [ ] 2.12 access 自然过期、refresh 续期和完整 token family 矩阵测试（自然过期已验证，管理 API 全矩阵待全量验收）

## 3. N3：管理员交互与生命周期

- [x] 3.1 interaction 复用 Admin 密码/SSO、现有会话和登录保护，不创建孤立 Admin session
- [ ] 3.2 challengeRequired/altcha 后仍能完成 OAuth 授权
- [x] 3.3 Consent 展示已注册 client_name/client_id/精确 redirect_uri/scopes，支持拒绝
- [x] 3.4 grant 保存 SSO connection/binding/integration epoch 与 identity link
- [x] 3.5 access/refresh/introspection/MCP 共用当前来源 enabled/link/epoch 校验
- [ ] 3.6 改密、重置、停用、logout-all 后 access/refresh/introspection 均失效（改密路径已验证，其余共享 credentialVersion 路径待全量验收）
- [x] 3.7 来源禁用、解绑、epoch 变化后 access/refresh/introspection 均失效
- [x] 3.8 受控 client 撤销服务/API，MCP 重新检查 client 当前状态并级联 grant
- [x] 3.9 client 撤销后 access/refresh/introspection 均失效

## 4. N4：MCP transport、错误与十二工具

- [x] 4.1 `/mcp` 排除全局 JSON/urlencoded parser，由 SDK 读取 raw body 并限制大小
- [x] 4.2 malformed JSON、413、版本、Accept、session、未知方法 transport 测试
- [x] 4.3 建立统一 MCP 错误归一化层，客户端与审计共用稳定 failureCode
- [x] 4.4 未知工具/无效参数使用 InvalidParams；scope/grant 使用 MCP 权限错误；业务冲突使用 `isError:true`
- [x] 4.5 提取共享 definition/values/revision/pagination schema 与 validator
- [x] 4.6 管理 Controller 与 MCP 共用 schema，tools/call 在读写前执行参数校验
- [x] 4.7 修正 update 缺 revision、revision/limit integer、menu/listColumns 等 contract
- [ ] 4.8 修正 opaque nextCursor 与 `visible/hidden/archived/all` state，验证真实翻页（Schema 已修正，真实翻页随 4.9 验收）
- [ ] 4.9 十二工具全部通过真实 ManagedContentService 正反向 contract tests
- [ ] 4.10 initialize/initialized/ping/JSON/SSE 经 Portal 真实验证
- [ ] 4.11 `/mcp` 专用长调用超时、心跳、取消和结果查询语义测试

## 5. N5：审计闭环

- [x] 5.1 requestId 从 Portal/Core 传入审计白名单并可关联请求
- [x] 5.2 failureCode 使用稳定代码，不使用原始 error.message
- [x] 5.3 状态统一 `success/failed` 并进入 operation-log 统计
- [x] 5.4 Bearer 401 的可识别 tools/call 记录审计，未验证身份字段留空
- [x] 5.5 成功、401、scope、grant、输入、revision、依赖异常审计测试
- [x] 5.6 token/密码/values/result 脱敏与审计写失败告警降级测试

## 6. N6：部署与真实客户端验收

- [ ] 6.1 单镜像 clean build、公开 metadata、OAuth/MCP/content smoke
- [ ] 6.2 多容器空卷启动、公开 metadata、OAuth/MCP/content smoke
- [ ] 6.3 Core restart/recreate 后 client/grant/JWKS 保持，单镜像 recreate 使用既有 `/data`
- [ ] 6.4 Host/X-Forwarded-Host 不改变 issuer/resource，日志无 token/私钥/密码
- [ ] 6.5 Portal `/mcp` headers、401、JSON/SSE、长调用真实回归
- [ ] 6.6 官方 MCP SDK 自己完成 DCR、浏览器 OAuth、refresh、撤销与内容闭环
- [ ] 6.7 Pi 浏览器 OAuth、refresh、错误恢复与真实内容闭环
- [ ] 6.8 Claude Code 浏览器 OAuth、refresh、错误恢复与真实内容闭环
- [ ] 6.9 修正 Skill 路径、表单编码、revision、cursor/state 和 MCP 错误恢复
- [ ] 6.10 更新 Developer Journey Scene 5、SDK OAuth/MCP 指南与 Portal 真实路径测试

## 7. N7：全量质量与归档

- [ ] 7.1 完整 Core 测试通过，不以定向 59 测试代替
- [ ] 7.2 Portal 测试、Core/Portal builds 与 clean image builds 通过
- [ ] 7.3 `check:docs`、文档测试、ports、permissions、licenses 与第三方依赖许可证审查通过
- [ ] 7.4 `openspec validate add-cms-mcp-oauth --strict` 与 `openspec validate --specs --strict` 通过
- [ ] 7.5 `git diff --check`、敏感信息和测试数据清理，工作区干净
- [ ] 7.6 独立只读复审无未解决 P0/P1
- [ ] 7.7 按当前提交和实际证据同步所有 tasks，不保留过度勾选
- [ ] 7.8 同步主 Specs 并归档 change（仅在全部验收完成后）
