# Design

## Context

现有公开接口以 interaction=redirect/credential-request/challenge 区分交互，AuthPanel 同时控制表单与挑战流程。账号、供应商实例、连接与 Realm 归属模型已工作，Supabase 已有用户邮箱密码手工登录成功。

## Goals / Non-Goals

Goals：只公开 form/redirect/custom-ui；适配器拥有任意登录交互；SDK 保持框架无关；前端通知经过服务端证明核验才能建立平台 Session。复用现有 Cache 原子操作与 RCAM。

Non-Goals：不实现真实扫码、邮箱 OTP/Magic Link、auth-next/auth-native；不动态执行远程 JS；不改变账号唯一性、verifiedEmail 信任准入或供应商数据。

## Decisions

1. `mode` 取代 interaction 及 Driver begin 的旧 kind，只有 form/redirect/custom-ui。OTP/QR 仍可作为表单描述的展示 hint，不再是顶层模式。可选 form 是默认渲染器工具；custom-ui 只需要受约束的 componentKey 和可序列化安全 data。
2. React 登录组件在 auth-ui 本地注册表注册（支持惰性组件），AuthProvider 接收该 registry；AuthPanel 选择准确 Connection 后加载组件。注册缺失明确不可用，不自动加载 URL、不自行降级换登录路径。服务器组件描述和真实运行模式必须一致。
3. 自定义组件接收 method、事务的安全公开上下文、限定当前事务的 bridge、onReady/onCancel。SDK 不管理字段、步骤、倒计时或供应商状态；不新增 useAuthFlow。
4. 新增 POST transactions/:id/actions/:action。服务端从 Cache 查固定事务，核验 Realm/Domain/Connection/绑定版本/配置指纹，通过部署 Driver.invoke 处理不透明 values。Driver 可返回安全 UI data 或 VerifiedExternalIdentity；供应商步骤存在 adapterState 私有 Cache，不放公开结果。
5. begin 生成随机 transactionToken，其摘要保存在 Cache，原值只返回给发起端 SDK。SDK 用私有 Map 保存，给组件的 context 不含该值。新动作与完成票据兑换必须核验 owner token；不能使用原事务 ID 或其他 SDK 实例领取完成凭据。普通 form 原有直接验证值与 OIDC callback 保持真实协议路径；owner token 不承担数据兼容功能。
6. Driver.invoke 返回 identity 后，平台缓存私有身份快照，生成短期 completionTicket（仅存摘要）。票据绑定事务与固定上下文。SDK finish({transactionId,completionTicket}) 进入已有 complete 链路，在服务端消费票据、重新检查来源并核验统一 identity 后交 RCAM/Session。UI 提供 success/userId/email 不能作为证明。票据兑换不再调用供应商验证第二次。
7. 动作、complete、cancel 共用事务操作锁（TTL 不超过事务存活期）；完成与取消原子消费事务，拒绝重放、来源变更、错误 owner 与旧组件迟到完成。动作失败可重试且有请求预算，票据就绪后只能完成或取消。SDK Session state 不保存表单值、票据、owner token；dispose 清理私有上下文。
8. form/redirect 继续复用当前实际实现。本轮使用明确的测试适配器验证 custom-ui 任意步骤和服务端证明。组件示例与协议示例可以本地安装，供应商 UI 与 server 分开入口。

## Risks / Trade-offs

- 自定义 UI 属于部署代码信任范围 → 本地注册、公开配置不包含脚本 URL；服务端仍不信任组件声明的用户身份。
- 新动作入口可被滥用 → 固定来源、owner、请求大小/次数、事务锁；适配器负责本身动作语义及安全错误。
- 旧观察快照存有 interaction → 不转换旧数据；当前运行/公开描述来自更新的适配器，正常重新检查生成新快照。保留已有已验收来源和用户。
- 自定义票据不替代标准联邦协议 → Auth0/Better Auth OIDC 继续 authorization code + PKCE；供应商 token 仍只存在服务端。

## Migration Plan

同步改动源码、调用方、测试、示例和当前设计文档；不增加兼容别名或旧端点委托。无数据库表迁移。构建 Contract→SDK→UI 后运行 HTTP/SQLite、现有登录回归、SDK、SSR 与真实 dev 页面检查；记录测试供应商和真实 Supabase 手工证据的区别。

默认 form.actions 使用同一 invoke/finish 通道。适配器可以返回下一份 form/challenge，UI 只渲染返回描述，服务器验证当前 action.key 和 fieldIds；不建立统一供应商流程 Hook。
