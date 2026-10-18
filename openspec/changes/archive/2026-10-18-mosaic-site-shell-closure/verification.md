# Mosaic Site 收尾验收

日期：2026-10-18。基准提交 `907ad7b` 与本变更工作区；实际代码由最终 Git 提交追溯。范围为基于 Mosaic Shell 的主站运行体验、接入说明和当前生产组合复验。

## 问题证据与实际改动

修改前在隔离 production 主站阻断 browser Shell manifest，中文暗色文档仍显示 `MF manifest HTTP 503 Retry capabilities` 和固定浅色背景；新增中文反馈验收实际失败。[修改前截图](../../../../docs/history/public-build/screenshots/mosaic-site-shell-closure/runtime-before-zh-dark-mobile.png)保留现场。

SiteRuntime 继续负责按需 Auth、SDK 获取及身份变化后重建。利用现有 Shell report 回调接入领域模块加载错误，没有增加另一套加载器；按运行代次忽略旧身份作用域的迟到回调。提示采用 uiText、页面语言和现有 Button/主题变量，不直接显示内部异常/地址。显式重试有进行态及同步重复操作保护，公开正文保持可读，恢复后重新连接真实能力。

Shell/示例/应用指南修正迁移前状态和已删除的验证码直通描述，明确主站是 Mosaic Site，Notes 和 Shell Example 为业务/技术示例，Portal 负责服务端入口。保留有职责的 SiteRuntime，不为替换异步调用形式而遮挡 SSR 正文。

## 生产进程和真实浏览器

`node packages/mosaic-site/scripts/acceptance.mjs` **16/16**。使用临时 Core/SQLite/local、实际迁移/Setup/管理员 API、随机凭据、真实 browser/Node MF、Next production 和 Portal。脚本仅复制白名单源码及 Portal 产物到临时同层目录；不读取体验 `.env.local`，不覆盖现有 `.next`。

| 范围 | 实际结果 |
| --- | --- |
| 当前构建 | 当前 Next 源码生产构建通过；实际 Portal custom server 默认组合运行，独立站点及外部 renderer 模式也可读取正文 |
| 首页/博客 | 主站品牌/SEO/语言原始 HTML，文章译文及真实 404；匿名公开页面不请求 Auth |
| 发布/媒体 | 发布版与草稿隔离，授权预览、重新发布/sitemap更新；PNG/MIME/SHA256一致，私有媒体拒绝 |
| 词条 | 同一实际词条经所选 Node/browser MF 分别 SSR/CSR 读取，后台更新/清缓存后为新值 |
| Shell故障 | 英文桌面和中文暗色360px正文保留，安全提示无内部地址；键盘重试，等待期间按钮禁用，多次Enter不增加重启请求，恢复后实际词条可读 |
| 领域MF故障 | browser内容manifest503时服务器内容仍可见，出现统一提示；重新连接后CSR为真实新词条，无需整页刷新 |
| 身份 | 实际本地密码注册/登录/资料、过期续期同次SSR和双Cookie交接、双标签页退出；Auth MF不可达时不显示旧用户，恢复重试后重新验证真实资料 |
| Zone | 内部目录/Core Gateway保留深链/query/body，剥离refresh Cookie，停用后旧路由拒绝 |
| 文档 | 全部21篇中英真实HTML、每页桌面截图；键盘搜索、目录锚点、实际SSR/CSR、语言/历史、360px菜单/代码局部滚动和暗色通过（嵌套脚本6组） |
| 软导航 | 两语言品牌/菜单/链接同步，延迟旧响应不覆盖新选择，缺译文不改变界面语言，移动菜单无溢出（嵌套脚本5组） |

浏览器 pageerror 列表为空；本轮新增的以下四张截图均已实际查看：

- [中文暗色故障](../../../../docs/history/public-build/screenshots/mosaic-site-shell-closure/runtime-failure-zh-dark-mobile.png)
- [键盘重试进行态](../../../../docs/history/public-build/screenshots/mosaic-site-shell-closure/runtime-retrying-zh-dark-mobile.png)
- [恢复后真实词条](../../../../docs/history/public-build/screenshots/mosaic-site-shell-closure/runtime-recovered-zh-dark-mobile.png)
- [英文桌面领域故障](../../../../docs/history/public-build/screenshots/mosaic-site-shell-closure/runtime-domain-failure-en-desktop.png)

## 定向回归

- reference-site 类型检查通过；22套件 **221/221** 测试通过。
- Shell **7/7** 生命周期/范围/加载测试、Portal **4/4** 代理/续期及运行打包器 **4/4** 测试通过。
- 真实文档示例 **12段** 编译并在隔离Core实际执行。
- `check:sdk-usage`、`check:legacy-client-auth`、`check:ports`、`check:packages`、`check:docs`、`check:admin-ui`、`check:licenses` 、正式规范80/80及变更严格校验通过。
- `check:zeabur` **10/10**，仅证明构建入口/变量/配置规则，不代表真实云项目部署。

## 生产镜像复验

当前源码候选构建 Core、Portal、Admin、可选 Notes 四个生产镜像，在独立 Compose 和新数据卷上执行 `scripts/production-install-acceptance.mjs`，**23/23** 通过。[候选补丁哈希、镜像ID及逐项结果](production-evidence.json)保留非秘密证据。四个主站运行变更文件逐一与候选构建上下文及记录哈希核对一致。

实际环境为 Linux arm64 / Docker29.4.0 / Node22.23.3 / SQLite/local / database认证状态，无Redis；两个本地HTTPS origin、独立反向代理和测试证书。覆盖空卷Setup、真实ALTCHA计算验证和HttpOnly管理员会话、生产依赖/许可/非root/无本机残留、站点/文章/词条/PNG及缩略图与私有拒绝、授权草稿预览、browser MF公开HTTPS及Node制品私网隔离、真实用户Auth MF、Notes公开/私有归属、保留卷重建后的内容/图片字节/用户/映射，以及停用后Core重启仍拒绝旧入口、重新启用数据保留。生产调试连接列表为空。

标准Dockerfile首行要求下载 `docker/dockerfile:1`，本机连接Docker Hub多次返回EOF/连接重置。实际验收在临时构建上下文移除这一条前端下载指令，使用Docker29内置BuildKit前端和已缓存Node基础镜像完成构建；产品源码Dockerfile未改，其余构建指令相同，原始/实际Dockerfile哈希和该差异已记录。此结果证明当前应用镜像及流程可运行，不将下载失败记为标准联网构建通过，也不等同真实Zeabur公网部署。

验收自建容器/卷及TLS私钥已清理，原有数据库/Redis容器和体验数据未动。候选镜像及无秘密记录保留本机，未推送公共镜像。

## 清理与限制

进程验收结束已关闭自建Core/MF/Portal/独立站点，删除自建SQLite/媒体/身份和临时源码目录；不修改体验库、账号、会话、媒体或私有配置。新增截图只有测试站点和临时资料，无密码/Cookie/token。Notes业务、仓库外package交付和公开发布不由本轮主站检查代替。
