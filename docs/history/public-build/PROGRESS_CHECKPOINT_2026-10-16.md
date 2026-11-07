# Public Build 进展快照：2026-10-16

这是用户决定暂缓继续开发时的交接记录，只描述本次保存与停服事实。当前能力和状态以[主需求§9](../../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)为准；后续行动统一维护在[恢复开发入口](../../public-build/EXECUTION_PLAN.md#7-恢复开发入口)和[待办索引](../../../TASKS.md)，不在本记录继续追加任务。

## 已保存的交付

| 范围 | 保存位置与事实 |
| --- | --- |
| T14 Mosaic理念博客 | 三组中英文章已在本地CMS发布，封面、正文流程图、译文和公开读取已验；[内容与图源](../../../content/mosaic-blog/README.md)、[验收归档](../../../openspec/changes/archive/2026-10-16-public-build-mosaic-story/verification.md) |
| T15开发者文档 | 21个双语文档入口与12段共享SDK示例，开发/生产文档验收通过；[SDK入口](../../SDK.md)、[验收归档](../../../openspec/changes/archive/2026-10-16-public-build-developer-docs/verification.md)、[正式规范](../../../openspec/specs/developer-documentation/spec.md) |
| 功能与归档提交 | `main`上的`3d9e2d3`为功能交付，`229d4bf`为归档与主需求状态同步，均已推送；本次收尾前fetch核对本地与origin/main一致、工作区干净 |

本次收尾只补恢复计划和交接索引，没有启动T16/T17。上述交付是本地体验站和文档的验收，不等于整版Public Build已公开发布。

## 运行与数据

- 本次停止了此前任务启动的Core `8084`、Portal `8086`与mosaic-admin `8090`进程组；停止前核对启动记录、进程父子关系、工作目录与监听归属，停止后三个端口均无监听。
- 本地数据库packages/optimus-api/data/optimus-api.sqlite和三个应用的受保护本地配置仍存在；packages/optimus-api/data/media中的20个文件在停止前后数量一致。没有删除数据库、媒体、配置或构建产物。
- 文章源稿与图源随Git保存；CMS发布状态、账号及上传文件属于本地持久化数据，不随Git推送。完整跨实例备份恢复仍按用户决定延期。
- 本次仅停止上述任务进程，未关闭共享Harness或其它基础设施。已移除本次启动器的临时PID记录，恢复时重新识别进程，不能复用旧PID。

## 恢复时先做什么

1. 按当前[开发入口](../../../README.zh-CN.md#开发入口)与[环境说明](../../ENVIRONMENT.md)使用既有本地配置启动三端；已有安装不重新执行Setup。Agent后台启动Portal时应显式指定packages/optimus-next项目目录，等待服务实际就绪后再验收。
2. 核对Core/Portal健康、后台登录入口、中文博客与文档。CMS中三组文章各有中英版本，内容来源与可重跑工具说明见内容README；不要把运营文章加入Setup或迁移。
3. 从T16需求与现有实现的差异分析开始，再创建OpenSpec。首版已确定为统一站点路径下的独立Zone页面；此前Notes的公开只读与管理嵌入不代表登录用户的C端写入已验。
4. T16形成真实用户闭环后推进T17，验证仓库外应用/package的制品、容器部署与独立消费者；将发现的缺口回写文档和Skill。T10–T12的安全渠道、公网与同版候选仍须分别验收。

## 保留的问题与边界

- Portal开发模式曾出现8秒读取超时/HTTP500及浏览器加载超时；当时Core直读正常，Portal冷建开发缓存并重启后完整博客复验通过，原根因未确认。实际经过见博客验收；复发时先记录具体请求与运行日志，不将一次恢复当成永久修复。
- Harness曾出现标签可见但简单控制命令也超时，用户刷新后恢复。标签列表不能证明控制链可用；不能把写入超时直接视为成功。
- AI翻译等待Agent基础；完整备份恢复、三项延期业务、旧包名/CLI/协议命名及完整module微前端不因本次暂停自动恢复。品牌继续使用Mosaic Base，存量技术标识另行迁移。

## 本次收尾检查

- 功能闭环复核时Core/Portal健康、后台匿名跳转、双语文档与SDK文档、博客及文章页均得到预期响应；匿名SDK可读六篇已发布文章。
- 文档引用检查、developer-documentation正式规范严格校验与差异空白检查通过；完整功能测试与生产构建沿用同源码的两份验收归档，本次文档收尾没有重跑或扩称全仓验收。
- 收尾文档提交后再次运行`pnpm check:docs`与`git diff --check`，并核对远端同步。
