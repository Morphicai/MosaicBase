# Proposal

## Why

站点配置分散且 Portal 首页依赖未初始化集合，包含虚构指标；博客仍是客户端读取，缺少真实 SSR、动态索引和正确 HTTP 404。T05 已交付可信的公开内容和媒体，需要接通运营到访客的链路。

## What Changes

- 一份有明确公开字段的 Site Config，统一管理名称、Logo、导航、页脚、首页、SEO，复用现有配置权限。
- 框架无关站点契约供 Core、后台和 Portal 共同消费；持久化、Setup 和默认模板统一。
- 官网/博客服务端读取，slug 单一路由，无 ID 兜底；删除仅转发类型/调用的内容 facade。
- 动态 metadata/robots/sitemap，仅列真实公开路由与发布文章；no-store 保证变更刷新即生效。
- 清理被替代的内置站点测试文案，不回填兼容旧配置；用户创建的普通文档不属于清理范围。

## Capabilities

### New Capabilities
- `site-configuration`: 公开字段的站点配置、授权管理与安装基线。
- `portal-content-rendering`: 服务端官网/博客、SEO 与可见性。

### Modified Capabilities
- `dynamic-content-wiring`: 首页文案改由明确站点配置消费，通用动态内容 SDK 保持独立。
- `collection-admin-and-portal`: 官网展示区使用站点配置，不依赖隐式集合；通用集合管理不变。

## Impact

Core 站点配置/统一迁移/Setup/内置文案种子；共享站点契约；Next Admin 设置及媒体引用；Portal 内容读取、布局、索引与 SDK 消费；默认 Docker 公开站点 URL 接线。
