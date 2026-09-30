# 被评审修订替代的 Auth Broker 初版计划

> 2026-09-30；保留历史 proposal/design/specs/tasks，不是已实施完成的归档。

本版要求所有服务实现私有 flow/ticket/complete、HS256 用户 proof、自定义 scoped Better Auth DB Adapter。评审后不继续按此清单执行；原已完成项只表示当时计划/图产物生成，未勾项目仍未完成。

2.1 的 Contract 形状为未集成原型；2.2 的 HS256 原型从未接入平台，已撤回。没有将原型测试冒充运行验收。

当前有效依据：[最终设计](../../AUTH_BROKER_FINAL_DESIGN.md)、[评审采纳记录](../../AUTH_BROKER_REVIEW_RESPONSE_2026-09-30.md)。新变更：auth-federation-foundation、auth-provider-method-management、better-auth-oidc-pilot；真实外部验收单独记录。

原文件相对源码路径沿用历史书写，只作过程记录，不作为现行实现指令或 OpenSpec delta。
