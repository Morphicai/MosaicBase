---
name: mosaic-app-development
description: 在 Mosaic Base 中创建或扩展独立业务应用，接入平台 SDK、Gateway 页面/API、受控管理入口和自有数据迁移，并完成真实功能验收。普通文案、品牌或单页样式修改不需要此流程。
---

# Mosaic 应用开发

在本仓库开发可独立运行的应用。先读用户业务需求及相关调用方，定位当前基座能力；需要新行为时按仓库 OpenSpec 流程拆成可验收的 change。不要把示例笔记模型当作用户产品的默认需求。

## 先复用当前事实

- [接入指南](../../../docs/APPLICATIONS.md)：当前支持的边界与验证入口。
- [独立参考站点](../../../packages/mosaic-site/README.md)与[服务端Portal](../../../packages/optimus-next/README.md)：MF消费、SSR、请求隔离与Zone续期交接。
- [持久化参考应用](../../../examples/mosaic-notes/README.md)：独立数据、两条目录入口、私有用户CRUD、自有MF及公开发布。
- [Gateway契约](../../../docs/GATEWAY_SCOPE_ROUTING.md)、[服务端SDK](../../../packages/server-sdk/README.md)、[管理嵌入SDK](../../../packages/admin-embed/README.md)：按当前合同实现，不复制第二套身份或权限协议。

## 创建起点

仓库外开发先读[开发kit指南](../../../docs/DEVELOPER_KIT.md)，使用kit分发的`create-app.mjs`；构建并打包自有`sdk/`后，可用`create-consumer.mjs`生成第二个独立Next消费端。外部安装必须保留根级本地tarball overrides并生成自己的锁，不能借用平台源码/node_modules。kit记录构建来源，最终镜像和MF真实业务仍须单独验收。

需要可运行起点时，从仓库根执行：

```sh
node .agents/skills/mosaic-app-development/scripts/create-app.mjs --key mosaic-journal --scope journal --out packages/mosaic-journal
```

生成器只创建新workspace包和登记草案，不注册服务、不写环境秘密、不复制数据库或依赖目录。随后按输出安装/构建，修改应用自己的模型、迁移和页面。参考Node22 SQLite只是一个可验证的起点；采用用户指定框架/数据库时保持相同HTTP与授权边界，管理界面复用应用内官方shadcn，不新建通用UI包。

生成包包含Shell启动器、browser应用和自有SDK MF构建。依照Notes说明登记分端模块与应用owner，再启动；运行领域SDK经Shell取得，不重新添加静态默认实例。私有用户笔记与管理员发布记录分表，后端按选定Auth MF验证realm/userId并在每条SQL限定归属；不能把query/body里的userId当作授权。

## 不能隐含跳过的接入边界

- 应用只访问自己的表和迁移，通过SDK/HTTP消费平台能力；不得复制平台Entity、共享平台数据库或逐条向Core添加业务路由。
- 平台只分发本服务派生密钥。用受保护环境编辑器配置，进程通过`mx-env run`等受保护注入；不要把值输出给Agent、写入代码/文档或传给浏览器。生成登记草案不是对线上写入的授权。
- 新代码用Mosaic名称；自有包使用`@mosaic-base/*`；Optimus导出与运行协议沿当前真实接口，按[技术命名边界](../../../docs/NAMING.md)迁移，不增加旧名兼容别名。
- 公开SSR客户端不带用户Cookie，按请求memo；带身份的ServerAuthSDK按请求创建。应用资源要声明自己的项目/目录策略，不因跨项目403而放宽Guard。
- 检查真实Gateway签名/Plane/audience，业务写入继续检查限定身份及业务权限。入口可见不等于写权限；主管理员令牌不能交给子应用。管理页遵守既有source/origin、opaque sandbox与续期协议。
- 当前registry一行只有一个entryType；页面Zone和嵌入管理入口需要按参考分别登记并指向同一后端。Portal目录发现有TTL，实际Gateway每次重新检查启停。iframe不等于module loader，公开同源Zone也不具备opaque隔离。
- 交付容器必须验证生产依赖闭包：Next被外置的MF runtime需从应用包直接解析，零构建包的main脚本不能漏装。站点配置在Setup后首次使用加载，安装前失败不能永久缓存；模板或本机node_modules能跑不代表镜像可用。
- 浏览器映射选择`platform.storage`时必须传入storageArea适配器，参考模板使用localStorage；身份切换会按app/realm/user清理旧范围，不能靠省略适配器或跳过forgetUser掩盖失败。Next页面要提供应用自己的逐请求CSP nonce，实际验证水合与CSR，SSR HTML出现记录不等于客户端已经运行。
- 应用自有数据库/媒体持久化、安装幂等和重启恢复是应用自己的交付内容。参考安装端点没有远程身份协议，必须限制原始服务端口；不要把它开放成公网管理API。

## 以实际行为结束任务

先运行应用模型/迁移测试，再在独立临时平台环境中执行真实登记→管理CRUD/发布→C端HTML/API读取→权限拒绝→进程重启→停用，保留必要截图和非秘密证据。覆盖用户选择的功能和失败恢复，不把mock、只读页面或存在SKILL.md当成闭环。

通用参考可运行：

```sh
MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PHASE=app MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
```

先构建Core和使用的SDK。修改应用业务模型后扩展其实际验收，不假定参考场景已覆盖新业务。最后同步调用方/文档/规范，运行`pnpm check:docs`和`git diff --check`，记录真实限制；完整备份、AI翻译、延期业务和module loader不自动进入本任务范围。

生成流程的独立验收可运行`MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node scripts/app-skill-acceptance.mjs`；它读取生成器产出的登记草案并只替换实际临时端口，运行后清理自己创建的临时包。
