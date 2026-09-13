## 1. 契约与服务 Scope

- [ ] 1.1 在服务目录中增加业务域唯一 `scope`，按 `plane + scope` 绑定唯一 target，校验 scope 格式、保留字、冲突和停用行为
- [ ] 1.2 固化 Gateway 的外部路径：`/{scope}/*` 页面、`/api/{scope}/*`、`/admin/{scope}/*`、`/internal/{scope}/*`，允许页面与 API 使用不同 target
- [ ] 1.3 固化入口前缀去除和本地路径转发规则，确保 `/api/order/list` 转发为 order-service `/list`
- [ ] 1.4 固化 serviceKey、scope、target 的配置版本和回滚格式，不把业务路由放进人工配置表

## 2. 认证装饰器与匿名语义

- [ ] 2.1 将 `@AllowAnonymous` 固定扩展为 `@AllowAnonymous("external"|"internal")` 两种语义，不再保留二选一实现
- [ ] 2.2 为 Admin、Client、Service、两类 Anonymous 建立统一的 route classification 元数据
- [ ] 2.3 检查业务 Controller 缺少认证语义的情况，构建或启动时 fail-closed
- [ ] 2.4 规定 health、metrics、manifest、路由发现只允许 Internal Anonymous 或明确的基础设施入口
- [ ] 2.5 由 Gateway 注入签名的 `plane` context，并补充错误身份访问矩阵：client 不能访问 admin/internal，service 不能伪装 admin，公网不能访问 internal
- [ ] 2.6 明确同一 localPath 在多个 Plane 暴露时必须有独立的认证声明，不能用一次匿名声明覆盖所有入口

## 3. optimus-api Gateway Module

- [ ] 3.1 在 `optimus-api` 中建立独立 Gateway Module，不注入任何 L2 业务 Entity
- [ ] 3.2 实现 Public 页面、Public API、Admin、Internal 四类逻辑入口和 scope 通配转发
- [ ] 3.3 实现请求方法、路径、查询参数、原始请求体、SSE/WebSocket/上传的安全透传
- [ ] 3.4 Gateway 只使用服务目录中的 target，不向浏览器返回内部服务地址，并为上游注入可信 plane/scope/audience context
- [ ] 3.5 目标服务不存在时返回可诊断的 404，不回落到其它业务服务
- [ ] 3.6 Gateway 对服务停用、scope 冲突和目标不可达提供 fail-closed 行为
- [ ] 3.7 验证 Gateway 与 optimus-api 本地 Controller 不形成路由循环和请求体重复消费

## 4. Manifest 自动生成与权限对账

- [ ] 4.1 从 Nest Controller、HTTP method 和现有装饰器扫描本地路由元数据，用于分类和校验，不生成逐条 Gateway 配置
- [ ] 4.2 从 `@Perm` / `@PermResource` 自动生成权限目录，不要求手工同步权限列表
- [ ] 4.3 将 Manifest 固定为应用级能力摘要，不要求列出全部业务路由
- [ ] 4.4 保留 Manifest 版本、指纹、拉取状态和历史，scope 仍以平台服务目录为准
- [ ] 4.5 为相同本地路径在不同 Plane 下的映射增加自动化测试
- [ ] 4.6 增加非法本地路径、跨 scope、保留前缀和缺少认证语义的反向测试

## 5. 服务间通信

- [ ] 5.1 为 Internal Plane 增加服务调用认证和目标服务校验
- [ ] 5.2 在 `@optimus/server-sdk` 或新 Service Client 中封装按 service/route 的调用方式
- [ ] 5.3 修正 Service Token，使调用方只使用自身固定 serviceKey 和专属派生密钥，业务服务不持有平台主密钥，不能通过任意 serviceKey 冒充其它服务
- [ ] 5.4 增加 issuer、subject、audience、过期时间和必要的唯一标识校验
- [ ] 5.5 禁止服务通过用户 token 获得服务级 grant，必要时使用签名 actor context
- [ ] 5.6 实现超时、错误归一、trace 透传和幂等写请求约束
- [ ] 5.7 增加服务直接访问其它业务端口和数据库的检查或部署级拒绝
- [ ] 5.8 为 Internal 业务写入和敏感读取补充 `@RequireGrant` 或等价的目标调用方策略，避免合法 service token 默认全能

## 6. 统一日志与错误

- [ ] 6.1 Gateway 生成/透传 `requestId` 和 W3C `traceparent`
- [ ] 6.2 统一 Gateway 与业务服务的错误响应结构，内部错误不泄露给客户端
- [ ] 6.3 实现 access log、security audit、business event、metrics 的职责分离；v1 统一结构化输出到 stdout，不新增平台日志数据库
- [ ] 6.4 默认脱敏 token、密码、完整请求体和敏感用户信息
- [ ] 6.5 验证 Gateway → marketing-service → points-service 的调用链可以按 requestId 查询

## 7. 现有入口迁移

- [ ] 7.1 将 `optimus-next` 当前直接读取 target 的 API proxy 改为调用 Gateway 入口
- [ ] 7.2 将 Zone 页面改为 `/{scope}/*`、Zone API 改为 `/api/{scope}/*`，均经过 Public Plane
- [ ] 7.3 将 Caddy 的业务转发收敛到 Gateway，不再直接暴露 embed 子服务
- [ ] 7.4 将管理端 embed/Wujie/native 容器的页面与 API 统一到 Admin Plane
- [ ] 7.5 将业务服务监听端口改为内部可达，确认公网无法绕过 Gateway
- [ ] 7.6 保留必要的版本化回滚配置，但不恢复公网直连作为常规回滚手段

## 8. 真实验收

- [ ] 8.1 验证 `/api/order/list` 能到达 order-service `/list`，以及页面 `/marketing/invite` 能到达独立 Zone target
- [ ] 8.2 验证 `/admin/order/create-order` 只接受 Admin 认证并由业务服务执行权限判断
- [ ] 8.3 验证 `/internal/order/create-order` 只接受 Service 认证
- [ ] 8.4 验证外部匿名商品列表可用，内部匿名 manifest/health 不可从公网访问，且 Public Plane 不能调用内部匿名本地路径
- [ ] 8.5 验证 client/admin/service 互相不能冒充
- [ ] 8.6 验证新增子应用本地路由无需逐条平台配置即可按 scope 访问
- [ ] 8.7 验证未知本地路由返回 404，停用服务后整个 scope 停止转发
- [ ] 8.8 验证服务间调用经过 Internal Plane、带调用方身份并可追踪
- [ ] 8.9 验证直接访问业务服务端口被拒绝

## 9. 文档与收口

- [ ] 9.1 更新 `ARCHITECTURE.md`，统一描述 `optimus-api` Gateway Module 与 scope 路由
- [ ] 9.2 更新 `ROADMAP.md`、`HANDOFF.md` 和服务接入文档
- [ ] 9.3 为一方、二方和未来三方分别记录路由自助发布与安全边界
- [ ] 9.4 记录从同进程 Gateway Module 抽取独立 Gateway 的触发条件
- [ ] 9.5 完成全量受影响测试、真实多进程验证后归档本变更
