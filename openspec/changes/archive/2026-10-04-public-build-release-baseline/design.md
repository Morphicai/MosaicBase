# Design

## Context

现有后台有 35 个入口页面及 126 个引用 Ant Design 的 JSX/TSX 文件。权限核心无 React 依赖，认证配置面板的呈现依赖 Ant Design Form，文章编辑器使用 ReactQuill 2 的 findDOMNode。后者与 React 19 不兼容。

## Goals / Non-Goals

交付明确技术基线和任务覆盖，验证已有面板行为后据此划定重写范围。T01 不交付新后台，也不把已有测试当作迁移后的验收。

## Decisions

- 独立 packages/optimus-admin，Next App Router + React 19 + Tailwind 4 + shadcn/ui。API、权限和 Provider 模型复用；供应商面板重做呈现，不复制运行时协议。
- 编辑器使用现有 Quill 2，通过客户端组件显式 DOM ref 初始化，避免 ReactQuill 的已移除 API。后续 T05 验证真实编辑、保存、图片和预览。
- 默认发布为单机 SQLite + Redis + MinIO + API/Portal/Admin/Better Auth。SQLite 两个服务各自持久化；MySQL 使用相同 TypeORM 迁移，只有真实验证后声明支持。
- 中文/英文；短文案默认语言回退；未发布译文不返回伪译文；发布和撤下显式刷新并以 60 秒作为上限。
- 目标 v0.1.0-alpha。真实用户数据受保护，升级说明明确破坏性变化；dev 测试数据规则不扩展到用户数据。
- T02 验证当前后台的可启动镜像；T04 后以 Next 后台替换运行入口，T12 用最终镜像全新复验。

## Risks / Trade-offs

- 后台无法通过简单换主题完成迁移 → 只交付首版九类工作区，未来模块从真实需求继续扩展。
- 本机 Docker daemon 尚未启动 → T02 启动本地运行环境并验证；不将缺环境写成安装已通过。
- 新后台暂时与旧开发后台并存 → 仅迁移阶段使用，正式入口切换后删除本次被替代的旧调用，不维持兼容发布产品。
- 一个月范围需要持续校正 → T01 固定功能和技术边界，每包真实验收后才计进度。
