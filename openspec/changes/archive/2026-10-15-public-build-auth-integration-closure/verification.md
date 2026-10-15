# Verification

2026-10-15，认证接入板块。完整Core/迁移后的临时SQLite、production后台、真实独立本地Better Auth服务和独立Portal开发进程；各自临时数据/随机秘密，未写体验库、未修改部署环境。

- 最终production后台浏览器34项通过：`mosaic-foundations-REexXH/result.json`。包含本轮Callback查看/真实剪贴板复制及全部前序认证场景。此前完整33项与当前副本一致；不把生产构建提示计入检查数。
- 原生来源保存/检查、目录/项目创建、公开按钮发布、实际AuthSDK注册/登录；自定义项目会话访问演示站profile返回403。来源吊销使旧会话与新登录拒绝；归档恢复为暂停，普通管理员不能进入控制面。
- 关联策略非法JSON、非法可信来源组合均拒绝，原值不变；断网保留输入/重试，合法保存重新打开一致。延迟写入时输入/按钮禁用、Escape不关闭且只提交一次。
- 争议fixture使用已真实注册的客户端UUID及已有Entity，在临时库创建拥有者、标识归属和两个争议。真实UI分别记录no-transfer/manual-recovery-required，审计记录管理员ID，原拥有者不变，重放409且不新增重复审计。该fixture不代替真实云供应商产生争议，也不声称人工身份恢复已实现。
- 就绪视图依据实际Connection数据库选项回读持久化SQLite，memory缓存显示开发条件未满足生产前提；单测覆盖SQLite文件/内存、Redis/memory及MySQL配置形态。只是数据库/状态基础条件，不是生产部署或容量证明。
- 真实Better Auth配对Broker与专用管理凭据，来源重读不含旧密钥。向禁用的Google项写临时测试Secret，供应商真实AES-GCM存储不含明文，安全响应只返回Configured标记；未发起Google授权。实际settings版本冲突拒绝旧写，重读后可保存；完整供应商重启保留revision、密钥存在标记和用户名方式。
- 导入供应商准确username路径，发布到演示站声明的default-client项目，配置正确应用回跳。实际Portal/AuthUI→供应商托管页→OIDC/PKCE→Core→Portal/profile成功，AuthSDK getUser/refreshSession和资料API读取同一UUID。供应商localhost与平台127.0.0.1分开，平台Cookie不传入供应商origin。暂停供应商并吊销后，真实会话与未来beginRedirect均拒绝。
- 已有关联用户的来源删除409，保留来源/关系；另建未用来源经UI删除，只有该本地来源移除，供应商服务仍健康。归档/删除确认不显示无关的会话模式选项。
- 插件拥有的字段/帮助/方式描述提供中英；固定callback只读，字段key与运行数据不因语言改变，业务名称保持原值。供应商OAuth callback与Broker callback分别展示，真实复制使用同一已验证剪贴板工具；共享工具提取后媒体验收29项回归通过，证据`mosaic-foundations-9r67Nk/result.json`。
- 浏览器本地回跳意图为斜杠加反斜杠外部主机时，C端仍回到自身语言首页且未请求外部域名。保留原始origin的Next配置解决loopback主机别名变化；未手工信任转发Host。
- 逐张审核高级治理、英文来源配置/供应商设置、中文设置、360px和深色、实际C端资料截图；修正CardHeader使用CardAction及弹出选择器未关闭的截图。敏感输入截图遮盖，未保存秘密或Cookie。
- Core6套件50项、供应商13项（含bundled Chromium托管页/OTP fixture/虚拟Passkey）、AuthSDK24项、共享契约33项、BFF28项、Portal21套件218项通过。Core/供应商/后台/Portal构建、后台类型和中英组件检查通过；文档/正式规范随归档检查。

## 排查与处置去向

| 现象与误判原因 | 实际原因 | 处置去向 |
| --- | --- | --- |
| 默认项目回跳编辑不弹窗，起初像选择器关闭时序 | 新安装Realm.publicConfig为null，但前端类型声明非空并直接取属性 | 修正所有相关可空配置类型与安全读取，真实默认项目编辑和BFF null回归；不做旧数据回填 |
| 争议能读但审查失败，容易归咎权限 | UI字段为identifierAuditId/identifierKind/action，真实API为id/kind/status/decision | 准确契约、正数ID路由和两种决策；真实事务回读与不转移验证 |
| 自定义项目登录成功但profile403，起初像登录失败 | profile属于演示应用的default-client资源 | 当前Auth用法说明资源范围；保留拒绝，实际C端按自己的项目验证，不放宽Guard |
| 回跳路径以单斜杠开头，看似内部路径 | URL解析器把斜杠加反斜杠变成外部host | 共用应用路径校验器、8项输入回归与真实浏览器拒绝外跳 |
| Cookie在语言首页丢失，表面像Session问题 | NextURL把loopback IP规范化为localhost | 使用官方skipProxyUrlNormalize配置、当前用法说明与实际origin断言；为有配置解法的既定行为，不提交上游bug |
| Escape后对话框似乎已关，语言选择却不可点击 | Select尚在关闭且父Dialog被aria-hidden；角色查询误认为Dialog消失 | 验收等待真实DOM listbox关闭，使用实际Close，失败保存消费者截图；不修改组件正常焦点语义或加任意长sleep |
| 供应商浏览器测试缺失Chrome导致失败 | 测试按macOS猜测安装了系统Chrome | 测试使用Playwright自带Chromium后13项通过，无需安装系统浏览器 |
| fixture按username找不到已注册客户端 | 登录别名与业务profile不同，不能用显示字段推定身份 | fixture消费AuthSDK实际返回UUID；与当前身份模型一致 |

验收脚本曾使用其它接口的refresh/reloadConfig习惯调用；已按真实AuthSDK接口getConfig/refreshSession修正，没有添加兼容别名。属于局部调用错误，既有AGENTS读取调用约束足够，不额外沉淀规则或提交工具反馈。

限制：未验证真实云Google/GitHub/Microsoft、SMTP/SMS投递或真实云凭据轮换；供应商单进程热切换不等于多实例同步。API全库tsc既存依赖问题独立保留。C端整体SDK基座应用化尚未实施，资料页的延期业务残留已列入后续任务；本轮只证明其真实身份、资料和回跳链路。完整键盘/对比度、公网HTTPS、Docker和整版候选验收另行完成。
