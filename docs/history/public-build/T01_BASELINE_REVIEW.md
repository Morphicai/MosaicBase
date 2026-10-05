# T01 技术基线核对

日期：2026-10-04。基准：`d71c9a0`，分支 `release/public-build-v0.1`。当前实施决定见 [技术基线](../public-build-v1-deliverables/TECHNICAL_BASELINE.md)；本记录只证明此次核对范围。

## 代码证据

- `optimus-ui`：CRA/React 18，35 个 index 入口，126 个 JSX/TSX 源文件引用 Ant Design。
- `pages/articles/components/QuillEditor.jsx` 使用 ReactQuill；已安装 ReactQuill 的 `lib/index.js:323` 调用 findDOMNode。React 19 已移除此 API，不能直接搬入新 Next 应用。
- 认证管理 ProviderConnectionPanel 使用 Ant Design Form 的验证、值读取与秘密清空；BetterAuthConnect 有独立方法表单。API 能复用，组件呈现需要明确改造。
- `@optimus/permission` 无运行时依赖；可继续用于新后台的显示判定，服务端守卫仍负责授权。
- 默认 SQLite 运行配置在 migrations 存在时关闭自动同步，Core 当前配置传入统一迁移路径。MySQL 备份模块不代表 SQLite 的完整备份恢复。

## 实际检查

1. `pnpm --filter optimus-ui run test --runTestsByPath src/router/RequirePerm.test.jsx src/pages/auth-console/providers/ProviderConnectionPanel.test.jsx src/pages/auth-console/providers/BetterAuthConnect.test.jsx src/pages/auth-console/providers/panel-registry.test.js`：4 组、20 项通过。输出有现有 React Router/Ant Design 警告，未阻断。
2. `pnpm --filter @optimus/permission run test`：类型编译与 54 项通过。
3. 源文件计数与 findDOMNode 调用核对完成；Node 为 22.22.1，pnpm 为 9.15.4。
4. `docker version`：客户端可用，OrbStack daemon 尚未启动。这是 T02 的环境准备项，不是 Docker 安装成功。

## 结论与限制

选用独立 Next App Router 后台，仅交付首版九类工作区；Quill 2 直接初始化；默认 SQLite/Redis/MinIO，Core/Better Auth 独立数据持久化；中文/英文与 60 秒生效上限；目标 v0.1.0-alpha。

以上测试验证现有 UI/API 边界及权限行为，不证明新后台已迁移、网站 SSR 已完成或镜像可安装。没有留下临时验证应用。真实后台、Docker 和完整恢复分别由后续任务验证。
