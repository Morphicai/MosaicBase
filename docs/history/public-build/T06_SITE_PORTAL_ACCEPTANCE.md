# T06 站点与 Portal 验收

日期：2026-10-05（Asia/Shanghai）。代码基准：`fc8fdc7` 后的 T06 变更。当前入口：[站点与 Portal](../public-build-v1-deliverables/SITE_AND_PORTAL.md)。

## 交付与检查

- 新增框架无关 Site Contract、Core 站点模型/接口、统一迁移与 Setup 写入；后台设置页、官网/博客 RSC、slug 网站入口、metadata/JSON-LD/robots/sitemap。
- 6 个定向测试套件，42 项通过：站点 HTTP、旧数据清理范围、路径、Setup、种子及 Gateway 归属。
- API、共享契约/SDK、Next Admin/Portal 生产构建通过；默认 Docker 三个角色构建和重建后健康。
- 现有 SDK 在 Node 进程匿名调用 `client.site.getConfig()`，字段一致且无内部操作者信息。
- SDK 约束扫描、种子 fixture 同步、文档引用、strict OpenSpec 和空白检查通过。

## 真实流程

自有本地 `morphix-t02`：真实管理员验证码登录，后台保存名称、URL、Logo、首页、页脚和 SEO。随后复用真实会话通过现有 CLI 创建、发布、保存草稿、重新发布和撤下文章，检查生产 Portal 请求。

1. 配置保存后下一请求 HTML 立即显示新名称/首页/页脚/Logo，无需建开发集合，不含虚构指标。
2. 关闭 JavaScript 仍读到已发布正文与图片，原始 HTML 有 description/canonical/Open Graph/JSON-LD。
3. 草稿不进入公开 HTML；重新发布后更新正文；撤下后 HTTP 404，sitemap 立即移除。未知 slug 和数字 ID 旧入口均 404。
4. sitemap 仅当前公开页面/文章；robots 使用当前域名并排除认证/API/私人路径。旧商业占位与开发页生产 404。
5. 匿名配置写入 401，未知秘密字段和危险 URL 400；真实仅内容权限编辑者访问/写入设置均 403，页面有权限反馈。
6. 模拟配置保存 503 后输入保留；360/768/1440 宽度无横向溢出，已查看截图。修正字体变量后标题使用共享 Newsreader。
7. 暂停自有 API 实例：首页 200 并明确内容不可用，文章与 sitemap 500，不把故障当 404；随后恢复 API，健康请求通过。

最终重新构建镜像和容器后，`public-build-site-check.mjs`（v1 脚本，未纳入基线）完整再次通过，未捕获未处理浏览器异常。CLI/storageState、截图和日志留在忽略目录，不提交凭据。

## 实际失败与修复

- 新 `/api/site` 没被 Gateway 识别为 Core，BFF 404：加入 Core 保留 scope，并禁止服务注册抢占该 scope；补路由回归检查。
- 静态 public/robots.txt 覆盖动态路由且仍指 example.com：删除旧文件。仅删除运行文件时 Next 仍持有启动文件索引，重启后验证；最终镜像已无旧文件。
- 原图业务名 thumbnails 被误判为缩略图桶，实测上传 200/读取 404：以生成路径尾部识别缩略图，保留业务名和前缀，统一检查/读取/签名/删除。
- 旧 Tailwind 配置引用 T03 已删除的 tokens：移除失效配置，使用 CSS 与共享变量。
- 首次 workspace 离线安装缺 tarball，改正常安装后构建；一次检查脚本误把原生 Response.status 当函数，修正后才验证会话状态。过期管理员 Session 通过真实验证码重新登录，未伪造 token。

未将这些过程说成首次全部通过。排障修复落在共享路由/存储/配置边界，维护说明落在当前指南。

## 数据与边界

只清理已识别的旧 builtin 站点模板及对应 document perms；迁移测试验证普通文档、同名非 builtin 文档与其他模块 builtin 文档保留。文章、媒体、管理员/身份配置不清理，不做旧配置回填。新 Setup 名称正确写入 Site Config；当前平面种子 10 表 86 行，其余用户输入与 Auth 关系同事务写入。

语言路由/独立译文发布归 T07；官方域名与演示数据归 T11。无缓存保证一致性，不宣称压力测试或跨实例 CDN 失效已验收。对象存储使用默认 MinIO，未涉及外部云授权或真实支付。
