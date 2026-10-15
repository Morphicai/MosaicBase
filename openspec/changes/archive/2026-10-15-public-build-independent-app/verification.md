# Verification

2026-10-15，独立持久化应用。Node22.22.1、当前完整Core/迁移后临时平台SQLite、production后台、Portal和独立Mosaic Notes进程；应用使用另一临时目录的SQLite文件/自身事务迁移。没有修改Core业务路由、平台数据模型、体验库或部署配置。

- 模型测试3项通过：文件close/reopen、重复迁移/版本、草稿/发布筛选、更新/删除、输入类型/大小/ID、SQL式非法ID以及公开HTML转义。
- 最终浏览器12项通过：`mosaic-foundations-CQVRpa/result.json`。此前11项完整流程也通过；最终增加真实网络失败保留输入、重试成功及两步确认删除。生产后台构建提示不计检查数。
- 两条目录登记主Zone及指向相同后端的管理入口，真实manifest读取并核对，派生密钥只在父/子进程内存交付，子应用环境不继承平台主密钥。两次幂等安装回读schemaVersion1。
- 页面/API通过Portal→Gateway实际读取，SiteSDK品牌和I18nSDK维护的标题出现在原始HTML。草稿不出公开页面/API，真实嵌入UI发布后可读；脚本式正文作为转义文本，未作为脚本输出。
- 原始端口和伪造Gateway头拒绝403，错误Plane/公开写路径拒绝；读权限管理员实际进入子应用读取，编辑UI禁用，直接PUT403且原记录保持不变。
- 完整停止/重启独立应用进程，同一文件与迁移保留原ID/正文/发布状态，公开API仍读到该记录。停用主服务后C页面/API404、旧委托403、不能重新签发目标身份；平台首页仍200。
- 英文公开页、中文360px、中文深色嵌入与失败状态截图逐张审核；宿主语言/主题实际同步，窄屏无横向溢出。参考UI采用有界请求、输入保留与后台返回的写权限，不复制权限通配逻辑。

说明：第一次验收脚本错误地用serviceKey参数调用fixture实际的key字段，已按调用方契约修正，没有增加兼容参数。workspace安装仅新增该示例importer，剔除pnpm顺带重排的无关peer解析，并以frozen-lockfile重新安装验证。

限制：示例Node SQLite实验API为单进程参考，不承诺多节点容量。公开页面为同源Zone的无脚本HTML，不等于不可信前端沙箱；管理入口仍opaque隔离。内部health/manifest/幂等安装不是已验证远程身份协议，不公开原始端口。当前页/API与管理分别登记是单entryType的真实约束。未交付module loader、跨实例备份或云部署。
