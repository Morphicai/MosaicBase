## Context

Commerce 已登记的 order-service V1 声明占用 Admin 入口。店铺使用独立 Page Zone，复用 order-service 的 storefront 页目标。

## Goals / Non-Goals

- 管理员在 Commerce 应用设置完成店铺审批，无需编辑服务地址、Scope 或 Gateway JSON。
- 继续独立管理商品发布、支付渠道启用和新交易开关。
- 复用现有服务目录、App 身份和审计，避免迁移服务声明协议。

## Decisions

1. ESMApp 调用同源工作区内的专用配置入口。入口要求平台服务读写和 Commerce App 写权限，并沿用 Auth 应用目录的超管约束。浏览器只读取可用于买家会话的 App 和 Realm。
2. 确认表单显示公开路径、Mosaic App 和 Realm。管理员提交后，Admin 按已有 order-service 记录生成仅有 Page 目标的 Zone。门户来源取部署配置，Scope 从静态根推导。已兼容的启用入口可复用，冲突或停用入口由管理员在服务目录另行处置。
3. 目录登记和 App 绑定分别使用原有接口及审计。App 绑定使用当前修订，并保留既有运营授权、语言、币种和销售状态。新 App 初始暂停交易。首次绑定可保留现有空币种列表的语义。
4. 只有已批准的 Zone 才能绑定。若登记成功后绑定失败，重读现状可复用该 Zone。页面显示失败阶段和可重试说明。相同修改重放时不重复登记；其他配置修改以冲突处理。每个 App 创建入口时使用确定性的目录 Key，避免对同一 App 并发批准多个新路径。

## Risks / Trade-offs

- Portal 有既有目录缓存，开放确认后短时间内可能仍返回 404。
- 目录与 Commerce 设置分属两个服务，使用可重试的顺序写入。审批前和未绑定时均可在隔离环境检查公开行为。
