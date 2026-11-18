---
type: Example
title: 博客应用从部署到内容和评论管理
description: 已验收的私有仓构建、SDK 登录和受控后台闭环。
tags: [blog, comments, acceptance]
sources:
  - id: blog
    resource: https://github.com/Morphicai/morphixai-cms/blob/main/examples/deploy-platform-blog/README.md
---

# 博客闭环示例

应用代码在 Gitea 私有仓，登记只读 Deploy Key。Mosaic 手动触发后，由 Coolify 通过 SSH 拉代码、构建、运行；部署健康并经批准后，Mosaic 才开放 Gateway 集成。[^blog]

一个运行实例承接三个用途：部署生成的托管服务、Portal 的博客页面 Zone、Admin 的评论审核入口。博客通过 `/blog/*` 公开页面；列表和文章使用 Shell 的 `platform.locale`。读者切换语言时地址不变：有已发布译文就显示译文，否则保留原文。已有的 `/:locale/blog/*` 链接仍可访问指定语言的文章。界面词条由 `mosaic-blog` 命名空间提供。[^blog]

编辑者在 Mosaic 后台发布文章，未发布的稿件在公开页面不可见。读者通过 SDK 弹窗登录后可发表评论；评论归当前显示的文章，各译文有自己的评论区。新评论先进入待审核状态，审核员从后台嵌入页批准后才对外显示。只读审核员可以查询，不能批准。[^blog]

验收至少记录部署编号、公开页面能否打开、草稿与已发布内容差异，以及待审、批准、拒绝是否按权限工作。开发或运营角色需要什么权限，按[管理后台操作](admin-workflows.md)确认。

[^blog]: https://github.com/Morphicai/morphixai-cms/blob/main/examples/deploy-platform-blog/README.md
