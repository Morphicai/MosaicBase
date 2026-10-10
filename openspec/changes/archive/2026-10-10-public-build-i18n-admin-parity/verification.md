# Verification

日期：2026-10-10。使用独立临时 SQLite 和临时 API/Admin/Portal 进程，不写开发库；服务退出后清理数据库。

- Core：2 个 i18n 套件、18 项测试通过，真实 SQLite 验证覆盖持久化、补缺、备注回导及非法批次不部分写入。
- SDK：21 项测试通过（含词条专项）。管理 BFF HTTP：12 项通过。
- Portal：20 套件、207 项通过。后台与 Portal 类型检查通过；API 全库类型检查未通过：当前编译器不能解析 fast-check types57 类型声明；不据定向测试宣称全库通过。
- `mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs`：11 项真实浏览器检查通过，含安装登录、跨语言编辑、刷新、导出/删除/回导、匿名 API、实际 SDK、博客英文提示、文档中文示例、360px、键盘和只读拒绝。
- 截图和结果仅含临时测试内容，位于运行命令输出的临时 artifacts 目录，不保存 Cookie、凭据或开发库文件。
- Harness 现有桥接 console 命令超时，本轮浏览器证据由隔离 Playwright 提供。

不覆盖：AI 翻译、真实云授权、备份、整版发布。词条公开读源语言仍为 zh-CN；站点默认语言和文章译文是不同机制。
