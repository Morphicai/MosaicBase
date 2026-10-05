# Public Build 技术基线（v1 交付，部分失效）

> **状态：部分已被替代，仅作历史记录。** 本文记录的 D-03（`optimus-admin` 后台）
> 与 D-04（`docker-compose.cms.yml` 部署组合）所依据的产物**不在当前基线**，
> 这两项决策的前提需要重新确认。D-01、D-05、D-07 仍然有效。
>
> 当前有效基线见 [Public Build 基线](../../public-build/BASELINE.md)；
> 决策现状与不一致点见 [整体任务进度 §9.3](../../PUBLIC_BUILD_REQUIREMENTS.md)
> 与 [现状总览](../../public-build/CURRENT_STATE.md) §7。
> 自 `docs/public-build/` 移入；旧路径不再保留：TECHNICAL_BASELINE.md`。

状态：已选定的技术基线；对应要求与验收标准见 [首个 Public Build 需求](../../PUBLIC_BUILD_REQUIREMENTS.md)。

## 后台

独立 Next App Router 应用 `packages/optimus-admin`，与 Portal 分开启动和构建。采用 React 19、Tailwind 4 与可自行维护的 shadcn/ui 组件；共享视觉组件在实际两个消费者需要时进入共享包。

| 首版工作区 | 必需行为 | 任务 |
| --- | --- | --- |
| Setup 与登录 | 初始创建、登录/退出、过期与无权限 | T02、T04 |
| 工作台 | 首版导航、真实状态和空数据 | T04 |
| 内容与分类 | 列表、编辑、草稿、预览、发布、撤下 | T05 |
| 媒体 | 上传、选择、公开可读和删除提示 | T05 |
| 官网配置 | 内容、Logo、导航、页脚、SEO | T06 |
| 多语言 | 网站文案、文章译文与发布状态 | T07 |
| 管理员与角色 | 查看/维护、最小授权与停用 | T08 |
| C 端用户 | 基本资料、来源和身份绑定信息 | T08 |
| 认证来源 | 适配器配置、方式目录、项目发布、启停 | T08 |

服务端授权由现有 Core 守卫完成，客户端复用 `@optimus/permission` 判定显示。不会用前端隐藏按钮替代权限校验。管理员认证与 C 端 Broker 会话继续独立。

供应商面板保留部署拥有的本地组件注册，呈现层不将 Ant Design Form 传入新后台的契约。运行时证明、身份目录和供应商 API 保持现有职责。

编辑器选择 Quill 2，客户端 DOM ref 初始化。现有 ReactQuill 调用 `ReactDOM.findDOMNode`，因此无法直接复制到 React 19。HTML 与图片处理复用当前语义，服务端安全验证由 T05/T10核实。

选择依据见 [T01 核对记录](../public-build/T01_BASELINE_REVIEW.md)。React 19 的移除项见 [官方升级说明](https://react.dev/blog/2024/04/25/react-19-upgrade-guide)，Quill 直接初始化方式见 [官方快速开始](https://quilljs.com/docs/quickstart)。

## 默认部署组合

- Node 22、pnpm 9，版本由 packageManager、锁文件与 Docker 一致控制。
- API、Portal、Admin 和 Better Auth 按运行角色独立进程/镜像目标；Compose 给出默认 CMS 组合。
- 默认 SQLite：Core 与 Better Auth 的文件各自持久化，运行入口先执行各自 TypeORM 迁移，关闭生产 synchronize。
- Redis 为认证/缓存共享状态，MinIO 为媒体持久化存储。缺少云认证、短信、支付和 AI 密钥不会阻断基础 CMS。
- MySQL 保留为同一迁移机制下的可选配置；PostgreSQL、额外 CPU 架构等仅按验证结果列为支持。
- 正式镜像不包含 `.env`、本机数据、会话、开发构建缓存或 dev 身份直通；公网 URL 和服务间 URL 分开配置。
- T02 已验证原 UI 的首次安装，T04 将默认 CMS 切换到 Next Admin 并重验空库安装；T12 在最终版本干净安装与恢复复验。

## 内容、语言与更新

网站正文与公开内容在服务端读取，浏览器首次 HTML 可读。当前草稿与已发布版本隔离；发布、撤下、修改站点配置后刷新缓存，生效上限 60 秒。

首版语言为中文 `zh-CN`、英文 `en`。后台静态 UI 使用本地 JSON，网站运营文案/内容由 CMS 管理，必要提示有本地兜底。文章译文独立发布；缺失译文返回明确状态而非伪装成该语言内容。URL、canonical、hreflang 与 sitemap 按已发布译文生成。

## 发布与维护

目标版本 `v0.1.0-alpha`。允许接口继续迭代，但实际用户数据不能按 dev 测试数据规则清理。每次破坏性变化提供迁移或备份/恢复说明。

品牌为 Morphix，规范与资源见 [设计指南](DESIGN_SYSTEM.md)；许可证在 T10 决定。官方演示选择只读默认体验，若需要可编辑体验则另设专用数据范围。公网资源与域名实际输入在 T11 核实，未上线不得记为已发布。

## 主线覆盖

| 需求 | 负责任务 |
| --- | --- |
| PB-01 品牌 | T03、T06、T12 |
| PB-02 UI/后台 | T03、T04、T05、T06、T07、T08、T12 |
| PB-03 内容 | T05 |
| PB-04 媒体 | T05、T09 |
| PB-05 网站/SEO | T05、T06、T07 |
| PB-06 配置 | T06 |
| PB-07 多语言 | T07 |
| PB-08 用户/认证 | T02、T04、T08 |
| PB-09 Docker | T02、T09、T11、T12 |
| PB-10 恢复/维护 | T09 |
| PB-11 公开安全 | 各功能包、T10、T12 |
| PB-12 演示 | T11 |
| PB-13 开源 | T10、T12 |
| PB-14 宣传反馈 | T12 |
| PB-15 质量证据 | 各任务、T12 |

已授权按 T01 → T02 → T03 → T04 → T05 → T06 → T07 → T08 → T09 → T10 → T11 → T12 顺序实施、验证和独立提交。商业计划书 T13 本次排除；阶段窗口是目标，不将任务数折算工期百分比。
