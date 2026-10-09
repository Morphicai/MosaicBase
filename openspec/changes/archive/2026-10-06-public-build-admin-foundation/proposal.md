# Proposal

## Why

Mosaic Base 名称与 B2“三模块＋两层”主 Logo 已固定并接入，A3/B3/C1 已保存为备用变体。当前仅有旧 Ant Design 后台，需要先完成 T03/T04 的设计基础、安装、登录与权限入口，再接内容、站点和认证管理。技术命名迁移和品牌公开使用声明仍是独立待办。

## What Changes

- 新建 `packages/mosaic-admin` 独立 Next App Router 后台，采用官方 shadcn/ui 标准组件与中性色语义主题，消费共享品牌；本变更不批量修改现有共享包名。
- 通过同源服务端接口建立 HttpOnly 管理会话，处理 Setup、验证码、登录、自己的资料、退出、过期与平台故障。
- 当前管理员自己的资料返回安全的身份与当前权限快照；导航只开放实际可用且有权限的入口。
- 提供真实只读内容列表，作为下一步编辑发布页面的落点；未实现的页面不挂默认导航。
- 为新后台分配独立开发端口，保留旧后台；声明配置、组件来源、运行方式与验收。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `admin-browser-session`: 安全的当前身份/权限快照、可用导航与网络故障行为。

## Impact

`packages/mosaic-admin`、`user/me`、端口登记与检查、工作区依赖、当前文档。无数据库结构变更，不改变身份目录或 Gateway plane，不接回已被否决的后台视觉。
