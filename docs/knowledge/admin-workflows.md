---
type: Playbook
title: Mosaic 管理后台操作
description: 在后台完成登记、发布、审批和访问验证。
tags: [admin, deployment, content]
sources:
  - id: deployment
    resource: https://github.com/Morphicai/morphixai-cms/blob/main/docs/DEPLOY_DELIVERY.md
  - id: admin
    resource: https://github.com/Morphicai/morphixai-cms/blob/main/packages/mosaic-admin/README.md
---

# 管理后台操作

## 发布独立应用

1. 使用有管理权限的账号进入 Admin。在「部署目标」连接 Coolify 并确认探活成功；能够触发部署与能够审批接入是两项权限。
2. 准备代码源。公开仓可使用可访问的 Git URL。私有仓走 Deploy Key：公钥在目标仓库登记为只读，应用登记填写仓库的 SSH 克隆地址和 Mosaic 私钥引用。Gitea 私有仓已经验收；GitHub App 和 GitLab 原生接入以当前任务状态为准。[^deployment]
3. 在「应用与部署」注册仓库与 `mosaic.app.yaml`，选择环境和目标后手动触发。推送代码不会替你点部署。
4. 记录系统返回的部署编号并等待健康状态。失败时从该记录查看摘要，必要时进入供应商日志。
5. 需要首次接入或新增平台能力时，在后台批准对应的健康部署。按应用声明登记页面 Zone、管理嵌入和 SDK 绑定，再从 Portal 和 Admin 的真实入口验证。[^admin]

## 发布内容

在内容管理选择正确分类和语言，创建并预览草稿，发布后从公开页面回读。独立应用可消费同一内容能力：文章发布不要求重新部署应用。评论审核属于博客应用的业务后台。

继续：[开发独立应用](application-development.md) · [博客闭环示例](blog-workflow.md)。

[^deployment]: https://github.com/Morphicai/morphixai-cms/blob/main/docs/DEPLOY_DELIVERY.md
[^admin]: https://github.com/Morphicai/morphixai-cms/blob/main/packages/mosaic-admin/README.md
