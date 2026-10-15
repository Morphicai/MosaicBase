# Design

## Context

复用Core控制面、关联策略、争议审计和Better Auth设置协议。争议Core返回id/kind/status/decision，UI却读取identifierAuditId/identifierKind/action。就绪输出通过SQLite标签直接判生产不可用，尚未区分持久化单实例与内存配置。

## Decisions

1. BFF/组件使用准确争议类型，展示目录、类型、状态与操作主体ID，选择no-transfer或manual-recovery-required；Core最终记录不可变审计，拒绝重复审查，不自动转移所有权。临时fixture用已有Entity创建可控争议和归属基线，明确不代替真实云身份争议产生。
2. 关联策略保留现有受保护JSON高级界面，前端检查JSON、后端执行字段与来源约束；错误保留输入。来源/项目/settings统一超时、同步互斥、忙时锁编辑；迟到结果按目标隔离。
3. Better Auth以真实独立本地进程/迁移/临时SQLite与随机运行/管理秘密验收。后台接入、settings写入/版本冲突、目录导入/发布和本地可执行方法走真实HTTP/AuthSDK；不调用云渠道或模拟投递后宣称实测。
4. readiness说明实际数据库持久化、缓存原子能力和单实例限制；SQLite文件+Redis可作为单实例形态，SQLite内存或memory缓存仅开发。这里只报告基础条件，不将布尔配置自检当成完整部署证明。
5. 供应商自己声明可选i18n字段/方式描述，父界面按locale通用解析并保留默认文案回退；内置插件和自有Better Auth提供中英。业务自定义来源名称/按钮不自动翻译，不在父容器按供应商品牌硬编码表单。
6. 实测C端回跳时，浏览器会把斜杠加反斜杠解释为外部主机；两处入口共用纯路径校验器。Next默认规范化会把loopback IP改为localhost，Portal启用当前版本的skipProxyUrlNormalize以保留原始请求origin，不在代理里猜测/拼接Host。真实浏览器验证Cookie同源与拒绝外跳。

## Risks / Trade-offs

- 审查fixture只验证记录和不转移，真实多供应商证明仍按独立验收条件。
- 供应商设置当前单进程热切换；重启回读可验证，不声称多实例同步或真实云秘密轮换。
- 高级UI保留开发者术语；当前任务不新增账号人工归属迁移流程。
