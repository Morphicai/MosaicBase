# Design

## Context

现有 client-sdk 使用全局 httpService、固定 `/api` 与旧 refresh 路径，无法表达 Realm/Connection，也不适合第三方应用或 SSR。

## Goals / Non-Goals

**Goals:** 提供 framework-neutral、实例化、Provider bridge 可选的 C 端 SDK。

**Non-Goals:** 不提供登录 UI、不实现外部 Provider 协议、不向浏览器暴露 Secret。

## Decisions

核心导出 `createOptimusClient` 和 Provider 无关 auth API；Supabase/微信以 subpath bridge 注入已有客户端。Cookie 是 Web 默认，跨域 Bearer/native 另立设计。

## Risks / Trade-offs

- [重构破坏 optimus-next] → 兼容 facade、先迁移 optimus-next、构建与浏览器 E2E。
- [SDK 变成业务大杂烩] → 认证/平台基础能力放核心，业务扩展自行提供 SDK。

## Migration Plan

保留旧 export 的兼容窗口，迁移 optimus-next 后以 semver 标记移除计划。
