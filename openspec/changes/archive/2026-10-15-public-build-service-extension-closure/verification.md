# Verification

2026-10-15，服务治理与扩展入口板块。完整Core/迁移后临时SQLite、当前production后台、独立Node示例及真实Gateway/SDK；随机端口/临时秘密，不修改体验数据库与部署环境。

- 治理最终23项production浏览器通过：`mosaic-foundations-iKzYJQ/result.json`。登记50字key、断网保留/重试、挂起提交锁定、真实创建/编辑回读；50/51边界另有BFF检查。
- 修改真实admin目标basePath使受控请求404，再经UI回滚原配置，版本递增且真实请求恢复200；无历史回滚明确无可用版本。安装真实失败/重试、manifest平台裁决/审批/拒绝、健康探测、停用与移除仍分别验证。
- 持有旧轮询响应，真实probe和写入回读后释放，旧状态不覆盖新checkedAt；轮询故障可见/恢复清除，成功轮询不清除活动表单校验错误。
- 嵌入最终30项production浏览器通过：`mosaic-foundations-alYXmB/result.json`。初次身份中断、恶意入口响应、HTML503和恢复；续期503同时通知宿主/消费者、成功后恢复。保留实际CRUD、限定身份、错误窗口、opaque隔离、CSP、过期/伪造/跨scope/普通管理员令牌拒绝、主题/语言、主动/自动续期、只读以及停用撤销。
- 实际HTTP共享网关4例先红后绿：admin/internal不转发Cookie，page/publicApi保留适用访问和应用Cookie并剥离管理员/嵌入/刷新/待关联凭据；上游不能覆盖平台会话，admin/internal不写Cookie，显式授权与网关上下文保留。范围为HTTP，不声称WebSocket Cookie边界已同验。
- Core/Gateway18套件228项、BFF29项、server-sdk19项、admin-embed2项通过。Core生产构建、后台类型/生产构建、中英控件检查通过；文档/正式规范随归档检查。
- 审核英文运行状态/登记弹窗、中文深色事件、360px深色编辑和英文深色嵌入截图。弹窗内滚动、窄屏无横向页面溢出；字段Tab顺序和Escape关闭有实际断言。截图中的部分内置服务故障来自隔离环境未启动其固定地址，不伪装为真实多服务部署健康。完整键盘/对比度和全宽度矩阵仍留候选验收。

## 排查与处置去向

| 问题 | 证据与处置 |
| --- | --- |
| 手工登记失败，发现入口却成功 | UI提交非法permCodes空数组；改为现有nullable字段的显式null，Core区分省略/清空，无迁移或旧数据回填 |
| 管理页始终显示旧成功状态 | 身份/HTML请求有界，续期失败停止旧身份重发；真实故障/恢复回归与SDK消费说明 |
| 父代理剥离Cookie但共享入口仍泄漏 | 实际HTTP echo上游复现4例，修复共享生产网关双向Cookie隔离并更新正式规范 |
| 三方文档误称新登记一律默认third-party | 后台/发现显式third-party，Core直接登记缺省first-party；如实说明显式登记要求，不把开源源码保密当成授权边界 |

限制：示例记录仍为进程内存，只证明嵌入协议CRUD；持久化独立应用在C端应用化阶段交付。真实云多机/HTTPS、WebSocket、Docker、公网发布、module loader和延期业务均不计本轮完成。API全库tsc既存依赖问题保留。
