# internal-delivery-candidate Specification

## Purpose

使内部使用者从同一版本取得可复验的 Mosaic 运行镜像、SDK 和 MF，并证明独立 Next.js 应用能消费这批制品。

## Requirements

### Requirement: 内部候选从确定的来源构建

候选入口 SHALL 从干净提交构建运行镜像和 Developer Kit，记录提交、实际镜像 ID、Kit 校验值及已选的运行时 MF。允许显式的本地预演，但 SHALL 明确区分证据类型。

#### Scenario: 未提交的工作区
- **WHEN** 维护者在有未提交改动的工作区运行正式入口
- **THEN** 入口拒绝标记为正式候选，不会误用同名历史镜像；明确指定预演可得到非候选结果

### Requirement: 独立 Next.js 使用交付的 SDK 读取真实内容

验收 SHALL 启动空卷的正式 Compose，完成 Setup 和发布，由仓库外的 Next.js 使用可校验 tarball、独立锁文件和正式生产构建读取公开文章与元数据。

#### Scenario: 内容发布、切换语言和重建
- **WHEN** 站点发布中英文文章，在文章中引用活动元数据，把源值从 50 改为 75 并发布，然后保留卷重建
- **THEN** 独立 SSR 能读取各自译文并以最终值展示；来源只有草稿时仍显示 50，发布后及重建后读取 75，公开响应不包含草稿或引用标记
