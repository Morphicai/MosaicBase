# Proposal

## Why

内容管理、仓库外 SDK 和默认安装已有分项验收。现有应用接入前还需要一次同源验证：从同一份代码构建运行镜像、MF 和 Developer Kit，再由仓库外的 Next.js 生产构建读取空库安装后发布的双语内容。

## What Changes

- 提供内部验收入口，固定提交、运行镜像 ID、Developer Kit 校验值和实际选中的 MF 注册表。正式验收拒绝未提交的工作区，允许明确标记的本地预演。
- 扩展现有隔离 Compose 验收。用实际 tarball 和独立锁文件启动 Next.js，验证公开 SSR 能读到文章、共享元数据、指定语言，以及来源发布和保留卷重建后的结果。
- 记录复跑方法和交付限制。外部 DNS、Multi-Zone、认证迁移、投递供应商和公共 npm 发布有独立的交付范围。

## Capabilities

### New Capabilities

- `internal-delivery-candidate`：单一来源的内部构建和仓库外内容消费验收。

### Modified Capabilities

无。

## Impact

验收脚本、Developer Kit 消费示例与发布文档。只有隔离验收实例和临时项目被创建；不修改默认部署、既有体验站或产品业务路由。
