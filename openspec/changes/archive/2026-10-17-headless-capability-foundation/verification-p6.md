# P6：生产部署组合与最终交付验收

日期：2026-10-17。范围为本变更 P6 / A11–A12；不包含 T17 仓库外制品交付或 T11/T12 公网发布。候选由基准 `c2d4418`、[源码补丁 SHA256 与镜像 ID](production-evidence.json)共同固定；已逐文件核对构建上下文与交付源码，运行补丁无哈希差异，最终提交由 Git 追溯。此前 P1–P5 证据只证明各自范围，本记录补充当前组合。

## 部署交付

默认 Compose 仅 Core、Portal、Admin 三个应用，SQLite + local 媒体 + 数据库认证状态，无 Redis、对象存储或额外制品服务。Notes 使用可选 Compose overlay、独立数据卷和专属身份卷，不额外映射公网端口。

Core 部署入口初次建立默认服务、MF 模块及应用映射；已有记录不被出厂值覆盖。Core 私网托管 Node MF；Portal/Notes 只公开 browser 制品及安全配置。Compose 为各消费者分别挂载自己的只读派生身份，Portal 不得到主密钥或 Notes 身份。Zeabur 的独立卷拓扑使用专属环境身份及不输出结果的受保护文件交付工具，生成的 Dockerfile/变量模板和说明同步；未连接真实 Zeabur 项目。

Portal/站点在实际使用时读取配置，安装前可以报告存活；失败配置读取允许后续重试，不通过本地 SDK 回退。原来的强制启动 instrumentation 已删除。应用配置成功加载后仍保持当前进程选择，后台修改后重启，不引入模块热替换或版本治理。

## 真实生产验收

`scripts/build-cms-images.mjs --with-notes` 从 Git 源码归档与显式工作区补丁构建四个镜像，排除环境、数据、开发产物和合成私有哨兵；构建上下文也反映候选删除的源文件。`scripts/production-install-acceptance.mjs <build-state.json>` 在独立 Compose 项目与新卷中通过 **23 项**检查，完整结果在 [production-evidence.json](production-evidence.json)。

| 项目 | 实际结果 |
| --- | --- |
| 环境 | Linux arm64、Docker 29.4.0、Node22.23.3 Alpine、SQLite/local、无Redis；两个本地HTTPS origin，经独立反向代理和本次生成证书访问；不是公网TLS或云项目验收 |
| 镜像闭包 | 四镜像以非root运行；实际入口/依赖、许可清单存在，未含本机环境、SQLite或测试哨兵；未把Jest/Nest CLI等孤立构建工具带入生产闭包 |
| 空卷与Setup | 真实迁移后数据库健康但未安装，Setup通过界面创建自设站点/管理员，再次安装409 |
| 管理登录 | 未知验证码拒绝；读取实际生成的验证码图片后完成真实登录，无固定测试账号或验证码绕过，HttpOnly管理会话正确 |
| 内容与媒体 | 管理API/UI实际写分类、发布文章和词条、站点配置；公开SSR与SDK显示实际数据；PNG原图SHA256一致，真实缩略图可读，私有媒体403；授权预览显示草稿而公开仍是发布版 |
| MF分端与身份 | browser manifest/chunk通过公开HTTPS地址加载；公开描述不含Core/Node地址，公开路径不能访问Node产物；Portal容器通过Core私网读取Node manifest；只读身份卷只含本服务secret |
| 生产调试隔离与文档 | 后台原始HTML不注入本机Harness连接，完整流程无相关WebSocket；同镜像中英文文档实际显示Shell、notes.personal及分端部署说明 |
| C端认证 | 浏览器通过所选Auth MF密码登录及资料页，平台Cookie为Secure/HttpOnly；重建后同一实际用户会话仍有效 |
| Notes | 限定管理身份真实创建已发布记录；普通用户通过业务MF界面创建私有数据，另一用户读/改/删均404，公开列表不泄露私有记录 |
| 保留卷重建 | 同镜像重建全部容器，管理员、站点、词条、发布版本、图片字节、认证、MF后台自定义选择与Notes公开/私有记录保留，私有与越权继续拒绝 |
| 停用持久化 | 已验证可读的管理身份在停用后拒绝；Core重建不重新启用Notes，旧页面/API/资源拒绝，主站保持可用；重新启用后原数据仍在 |

截图位于该脚本生成的独立临时验收目录：Notes、授权草稿预览、站点设置和媒体页。已实际查看代表截图；它们是生产交互证据，不是逐页重新设计。非秘密结果保存在上述仓库内JSON；密码、Cookie、token与TLS私钥不提交。

## 回归与文档

- 221项参考站点测试、4项真实SQLite MF配置测试、4项Portal代理/续期测试、5项Notes模型/迁移测试通过；12段文档示例编译通过。
- 17项部署生成/变量/身份协议/运行闭包测试通过；临时构建上下文增加/删除一致性检查通过。类型检查及实际容器构建通过。
- `check:sdk-usage`、`check:legacy-client-auth`、`check:admin-ui`、`check:perm-codes`、`check:perm-sync`、`check:ports`、`check:packages`、`check:docs`、OpenSpec严格校验与`git diff --check`通过。未声称全库测试、全部数据库或全部CPU通过。
- 当前架构/图、部署、Zeabur、SDK、Notes、应用Skill及恢复开发入口同步。当前指南从“完整Zone未完成/仅P1–P2”转为已交付边界；历史阶段记录保留其当时语义。正式规范同步后归档整个变更，T17及其它未完计划不补勾。

生产验收暴露并修复两类本机依赖会掩盖的问题：零构建workspace包的根入口脚本漏装；Next外置MF运行时缺少应用侧直接生产依赖。相应修复进入共享打包器、依赖清单和回归测试，Skill提示以实际生产闭包验收；不通过打包开发调试工具掩盖依赖问题。截图还确认管理端存在生产Harness注入，已改为仅development渲染并加入真实生产回归；未向外部系统提交反馈。

## 清理与限制

所有写入只落在脚本创建的独立Core/Notes卷和临时账号/会话。自建Compose容器、卷及临时TLS私钥已清理，原有Docker栈、体验数据、账号、媒体及受保护配置未动。候选镜像与非秘密构建/验收产物保留在本机；不表示已推送公共镜像或Git。

实际公网Zeabur项目、域名/供应商回调、Linux amd64、MySQL组合及云存储账号另验；文档与生成器检查不能替代这些。完整备份/灾备、AI翻译、复杂MF治理、同页UI微前端、延期业务及仓库外package安装/交付保持原边界。T16闭环不等于整个Public Build或公开版本已经发布。
