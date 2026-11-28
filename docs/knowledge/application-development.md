---
type: Guide
title: 开发和接入独立业务应用
description: 使用 Developer Kit、应用部署声明及注册契约完成交付。
tags: [developer-kit, sdk, manifests]
sources:
  - id: kit
    resource: https://github.com/Morphicai/morphixai-cms/blob/main/docs/DEVELOPER_KIT.md
  - id: manifest
    resource: https://github.com/Morphicai/morphixai-cms/blob/main/docs/DEPLOY_MANIFEST.md
  - id: sdk
    resource: https://github.com/Morphicai/morphixai-cms/blob/main/docs/SDK.md
---

# 开发和接入独立业务应用

1. 从与目标 Mosaic 版本匹配的 Developer Kit 开始。交付包提供 SDK tarball、类型、应用生成器和完整性清单；无需复制 Mosaic 源码或接入其 `node_modules`。[^kit]
   有构建权限的维护者可以从仓库根目录运行 `node scripts/build-developer-kit.mjs --out /tmp/mosaic-kit`。拿到交付包后，用 `node /tmp/mosaic-kit/create-app.mjs --key my-app --scope my-app --out /tmp/my-app` 生成独立项目。
2. 在独立仓库实现应用和自己的持久化迁移。通过 Shell 选择应用声明的能力；浏览器和服务端 SDK 分开初始化。服务端调用使用应用自己的身份和已批准能力，保留自己的用户态校验。
3. 在仓库根目录提交 `mosaic.app.yaml`，声明 Git 或镜像来源、构建方式、端口、健康检查、运行配置和所需能力。秘密通过环境的密钥配置提供，在文件里只声明类型或引用。[^manifest]
4. 确定公开页面与管理面：例如页面应用注册 `/my-app/*` 并处理该路径，管理入口使用受控嵌入、独立的业务 API scope 和权限。多语言 URL 是应用选择；若登记 `/en/my-app/*`，由应用决定它和已有内容的对应关系。
5. 按[管理后台操作](admin-workflows.md)部署。验收真实访问、业务数据持久化、登录与授权、无权限的反向用例，以及重复部署后的行为。参考[博客闭环示例](blog-workflow.md)。

公开应用可在自己的 Shell 映射中接入 `platform.locale`，获取当前 Portal 访客语言。业务代码决定是否把它传给 `i18n.messages.load(namespace, locale)`、日期格式或内容查询；显式注册的语言路由依旧由应用解释。[^sdk]

[^kit]: https://github.com/Morphicai/morphixai-cms/blob/main/docs/DEVELOPER_KIT.md
[^manifest]: https://github.com/Morphicai/morphixai-cms/blob/main/docs/DEPLOY_MANIFEST.md
[^sdk]: https://github.com/Morphicai/morphixai-cms/blob/main/docs/SDK.md#public-language-preference
