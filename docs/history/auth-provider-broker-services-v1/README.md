# 被评审修订替代的 Auth Broker 初版计划

> 2026-09-30；保留历史 proposal/design/specs/tasks，不是已实施完成的归档。

本版要求所有服务实现私有 flow/ticket/complete、HS256 用户 proof、自定义 scoped Better Auth DB Adapter。评审后不继续按此清单执行；原已完成项只表示当时计划/图产物生成，未勾项目仍未完成。

2.1 的 Contract 形状为未集成原型；2.2 的 HS256 原型从未接入平台，已撤回。没有将原型测试冒充运行验收。

当前有效依据：[认证架构](../../AUTH_ARCHITECTURE.md)、[适配器协议](../../AUTH_PROVIDER_EXTENSION_PROTOCOL.md) 与正式规范。评审时的修订依据保留在 [旧最终设计](../auth/designs/AUTH_BROKER_FINAL_DESIGN.md) 和 [采纳记录](../auth/records/AUTH_BROKER_REVIEW_RESPONSE_2026-09-30.md)；相关基础变更已经归档，真实外部验收按各自日期记录。

原文件相对源码路径沿用历史书写，只作过程记录，不作为现行实现指令或 OpenSpec delta。
