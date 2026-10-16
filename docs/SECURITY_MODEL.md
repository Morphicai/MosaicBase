# 当前安全边界

本文说明当前实现的身份、授权和部署边界，不承诺所有部署组合或依赖风险均已解决。报告漏洞的方式见根[安全政策](../SECURITY.md)，公开交付前的检查见[发布指南](RELEASING.md)。

## 入口与身份

默认 CMS 部署只向浏览器暴露 Portal 与 mosaic-admin，Core、可选Redis和独立业务服务置于内部网络。该边界依赖[实际 Compose](../docker-compose.cms.yml)与部署网络，应用代码不能阻止操作者额外暴露内部端口。

| 调用方 | 当前边界 | 实现或协议 |
| --- | --- | --- |
| 管理员 | 后台通过 BFF/HttpOnly Cookie 处理会话；Core 校验身份与具体操作权限，菜单显隐不能替代服务端授权 | [统一守卫](../packages/optimus-api/src/shared/guards/unified-auth.guard.ts)、[后台说明](../packages/mosaic-admin/README.md) |
| C 端用户 | 平台验证会话，资源声明自己的项目/目录策略；业务还需校验用户可操作的数据范围 | [认证架构](AUTH_ARCHITECTURE.md)、[AuthSDK](../packages/auth-sdk/README.md) |
| 独立服务 | 每个 serviceKey 使用派生密钥；接收方验证服务身份、启停状态及需要的 grant | [服务身份](../packages/optimus-api/src/system/auth/service-token.service.ts)、[服务能力守卫](../packages/optimus-api/src/shared/guards/service-grant.guard.ts) |
| 嵌入管理页 | 服务限定的短期管理身份、实时自省、来源/窗口与握手校验；业务读写权限仍分别检查 | [嵌入协议](../packages/admin-embed/README.md)、[ServerSDK](../packages/server-sdk/README.md) |
| 匿名访客 | 读取公开配置、已发布内容和公开媒体；草稿预览与私有媒体使用另外的授权路径 | [媒体](MEDIA.md)、[内容发布规范](../openspec/specs/content-publication/spec.md) |

未声明权限语义的管理接口默认拒绝；服务能力接口要求明确 grant。Gateway 的路径可达性与目标应用的身份/业务授权是两层检查，不能只做其中一层。失效时限还受具体会话和 SDK 缓存契约影响，不将某个即时回读验收扩称为所有消费者零延迟撤销。

## 代码和数据隔离

业务应用持有自己的数据库与迁移，经 SDK/HTTP 使用平台能力。这个约定需要独立数据库凭据、文件权限和内部网络配合；平台不会自动阻止操作者把数据库或主密钥共享给其它应用。

公开 Zone 与主站同源，不能作为不可信 JavaScript 的安全沙箱。第三方管理 iframe 的 opaque origin、CSP、握手与短期身份约束见嵌入协议。iframe 隔离不等于任意第三方服务代码可安全运行，也不等于完整 module 微前端已实现。

只向子应用分发自己的派生身份秘密，不分发平台主密钥。服务目录不存签发该类服务身份的主密钥，但平台数据库仍含用户、会话和加密凭据等敏感数据；不能声称“整个数据库泄露无影响”。

## 部署者需要维护的边界

1. 为当前配置生成独立持久秘密，不使用文档中的示例值作为生产凭据；配置规则见[环境指南](ENVIRONMENT.md)。
2. 生产关闭测试认证绕过，设置真实 origin 和 HTTPS，限制 Core、可选Redis与业务端口的网络访问。
3. 保持数据库、媒体、认证配置和秘密的访问权限，按实际候选验证升级和容器重建。
4. 根据最终安装包与镜像复核依赖风险，区分默认可达路径、可选配置和已延期模块；依赖告警不能简单归零或直接等同于可利用漏洞。
5. 使用测试身份和独立临时数据验证匿名、越权、停用及故障路径，不在已有运营数据上执行破坏性验收。

## 尚未承诺的能力

完整跨实例备份恢复、平台主密钥轮换、多实例供应商设置同步、任意第三方代码沙箱、所有云认证/投递与所有数据库/CPU 组合不在当前已验证默认能力中。C 端完整 Zone 用户流程和仓库外应用交付仍按 T16/T17推进。

当前范围与验收依据见[主需求状态表](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)及[认证验收](AUTH_ACCEPTANCE.md)。[早期安全模型](history/auth/designs/SECURITY_MODEL_2026-09-05.md)保留当时攻击树与设计取舍，不作为当前上线或全覆盖保证。
