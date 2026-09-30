# Tasks

## 1. Spec 与修改范围

- [x] 1.1 完成 proposal/design/10 份行为 spec 和任务清单，验证 openspec validate --strict 通过并维护需求／场景对照。
- [x] 1.2 复用已确认的 Birdview 目标方案，列出实际文件和约束，渲染本次 planned 活动并校验地图／活动一致。

## 2. Provider 协议与证明

- [ ] 2.1 定义 v1 请求上下文、方法目录、flow、ticket 和结果验证；Contract 测试覆盖字段替换、敏感输出和稳定摘要。
- [ ] 2.2 在 server-sdk 与平台服务身份层实现专用 proof 签发／验签；真实签名测试覆盖 type、audience、nonce、摘要、过期和篡改。
- [ ] 2.3 演进 Remote sample 为 begin/complete/cancel 和一次性 flow/ticket，删除 /assert；HTTP 行为测试覆盖未授权、错误 flow、重复消费及错误凭据。
- [ ] 2.4 平台 Remote Driver 调用同一协议并重核服务 grant；集成测试证明错事务／签名／服务停用不产生会话。

## 3. 平台模型、准入与会话

- [ ] 3.1 补 Integration 外键、共用配置／开关、方法元数据和 readiness 表迁移；SQLite/MySQL 同迁移定义及旧数据副本验证。
- [ ] 3.2 实现实例创建／配置／状态、稳定来源限制及方法导入；控制面测试覆盖重复导入、子开关保持和 Secret 零回显。
- [ ] 3.3 扩展受审核 provider-account 锚点与本次证明准入；SQLite 身份测试覆盖同实例多方法同用户、错 namespace、同邮箱补证和锚点冲突。
- [ ] 3.4 公共清单与 begin/complete 共用有效性检查；HTTP 测试覆盖未就绪、暂停、归档和指定路径不回退。
- [ ] 3.5 区分暂停／撤销并保存需执行的上游租约；会话测试覆盖暂停旧会话、安全停用和临界点续期。

## 4. Better Auth 独立供应商

- [ ] 4.1 新增独立 ESM 服务包、固定依赖、health、端口槽位和启动文档；Linux 生成 lockfile，构建／frozen 安装和端口检查通过。
- [ ] 4.2 实现 Provider 私有表和统一 TypeORM 迁移；SQLite/MySQL 空库与重复执行验证，主服务不访问其认证表。
- [ ] 4.3 实现 scoped DB Adapter 的 CRUD/count/事务／原子消费；官方固定版本 Adapter suite 和跨 scope/并发行为测试通过。
- [ ] 4.4 实现密码／注册流程和安全结果桥接；真实 Better Auth 实例验证正确／错误密码、未验证注册及 Domain 隔离。
- [ ] 4.5 实现 Google 发起、库回调和一次性 ticket；本地 OIDC fixture 验证 state、nonce、明确方法、错误回调和重复 ticket。
- [ ] 4.6 验证关闭隐式邮箱链接后的安全补证和库侧失败；平台 HTTP 测试证明供应商成功但 RCAM 拒绝时没有业务会话，不依赖库私有接口。

## 5. 方法目录、检查与同步

- [ ] 5.1 将管理发现／检查移到统一 Adapter，Better Auth RPC 与手动配置使用同一描述符；测试未知方式、缺权限和部分目录。
- [ ] 5.2 更新 Auth0 Application 分配查询和 Supabase 基本 flags／详细检查；HTTP fixture 验证完整性、分页与敏感字段白名单。
- [ ] 5.3 实现逐能力版本化检查与实际试登录记录；测试配置／Secret 变化、期限和检查故障不伪装成空清单。
- [ ] 5.4 实现手动与定时 reconciliation；测试新增不自动发布、明确撤回阻止新登录、失败不删除身份及本地开关不被覆盖。

## 6. SDK、UI 与后台

- [ ] 6.1 SDK 支持统一方法描述及按 Connection 能力注册／认证；测试多 Google、多密码、错误路径、SSR 隔离和状态订阅。
- [ ] 6.2 默认 Auth UI 按交互渲染全部有效路径并处理 pending/error；前端行为测试验证明确选择，不把未知交互当密码。
- [ ] 6.3 后台按 Integration 展示方法目录、四类状态与 Realm 发布，提供同步／检查／导入／独立启停；页面集成测试覆盖操作与刷新结果。
- [ ] 6.4 同步 Portal 调用方与架构／使用文档；Next 构建、legacy 引用检查和页面／弹窗共用入口验证通过。

## 7. 配置到可用验收

- [ ] 7.1 CLI 增加通用注册与供应商管理所需能力／示例，不创建固定业务 CI 场景；CLI 测试验证跨进程 Cookie 和输出脱敏。
- [ ] 7.2 启动真实 Better Auth Provider 与平台 API，经 CLI 完成配置→发现→导入→发布→注册→登录→refresh→logout→撤销；记录实际 userId 稳定性和数据影响。
- [ ] 7.3 完成真实 Google 授权与多来源原始身份／邮箱证明验收；缺凭据时保持未勾选并明确列出所缺配置，fixture 不代替该证据。
- [ ] 7.4 汇总各 spec 场景的实际检查、更新当前事实／目标图与架构文档；OpenSpec 严格校验、相关构建和 diff 检查通过，无多余兼容端点。
