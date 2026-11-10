# Verification — consolidate-c-end-apps(2.4 收尾 + 4.2 双组合联测记录)

日期:2026-11-10。拓扑:Core 8084 + Portal 8086 + Admin 8090 + default-site 8184 + zone-content 8108 + zone-marketing 8112 + node MF 源 53005,全部 Node 直启(`pnpm dev:c-end`)。既有开发库保留未重置;验收产生的启停均为注册行数据变更,结束后已恢复并复核(13/13 enabled,分发矩阵回归)。

## 过程中发现并修复的真实缺口

**Portal Upgrade 隧道转发外部 Origin 导致 dev 水合卡死(本次修复)**。现象:经 Portal(8086)访问任意 C 端应用,SSR 正常但水合永不完成(客户端挂载的组件不出现,零 pageerror)。取证链:

1. 浏览器 HMR WebSocket(`/_next/hmr`)经 Portal 握手失败:"Connection closed before receiving a handshake response";Portal 日志 `portal_tunnel_error: Parse Error: Expected HTTP/`。
2. 逐头隔离:裸 Node 客户端不带 Origin 时隧道 101 正常;带浏览器同款 `Origin: http://127.0.0.1:8086` 即失败——**直连上游 8184 也失败**,与 Portal 无关。
3. 根因:Next dev 的 HMR Origin allowlist 接受 `localhost`、拒绝 `127.0.0.1` 字面量(实证:8184 直连 `Origin: http://127.0.0.1:8184` → Parse Error;`http://localhost:8184` → 101)。改写为上游自来源仍会在 127.0.0.1/localhost 混用时踩同一 allowlist。
4. 修复:`proxyUpgrade` 剥掉 `Origin` 头(与 HOP 头同语义的逐跳信息),外部来源由补写的 `x-forwarded-host` 保留(`packages/optimus-next/src/server.ts`);`test/ingress.test.cjs` 新增回归用例(带 Origin 的升级握手必须 101 且上游看不到 Origin)。**portal ingress 测试 7/7 绿**;修复后经 Portal 的 HMR WS 101,水合恢复(见 A 组浏览器证据)。

与 split 验证(2026-11-08)记录的两个既有怪癖的关系:其中"dev 经 Portal 的 HMR WebSocket 不通"即本缺口,本次已修;"uiProxy 回退读 PORT||8082"遗留怪癖未动(波 C 材料)。

## 2.4 provision 幂等重跑

注册配方落成可重复脚本 `examples/zone-businesses/provision.mjs`(13 行 = README 表格;凭据只从环境变量读,值不打印;DRY_RUN 支持;收敛后自检)。对既有开发库连跑两次:

| 轮次 | created | updated | unchanged | 收敛验证 |
| --- | --- | --- | --- | --- |
| 第 1 次 | 0 | 0 | 13 | 13 行全部存在且启用 |
| 第 2 次 | 0 | 0 | 13 | 通过 |

第 2 次前后 `configuration_revision`/`updated_at` 快照 diff 为空——**复跑零写入**,同时证明开发库现状与 README 配方逐字段一致。

## Phase A 参考组合(13 行启用,经 Portal 8086)

| 检查 | 结果 |
| --- | --- |
| 分发矩阵 | `/en-US/blog`、`/zh-CN/blog`、`/docs`、`/docs/getting-started`、`/products`、`/use-cases`、`/pricing`、`/components`、`/activity`、`/design-system-demo`、`/auth-modal-demo`、`/debug-login` 全 **200** |
| bare-path 307 | `/blog` → 307 `Location: /en-US/blog`;`/blog/hello` → 307 `/en-US/blog/hello`——Location 为相对式,不泄漏内部 8108 来源(与 split 期绝对式 8086 回写等价且更稳,任何入口主机名都成立) |
| hreflang/canonical | `/en-US/blog`:canonical + en-US/zh-CN alternate + x-default 齐全(React SSR 输出 `hrefLang` 驼峰属性) |
| sitemap 聚合 | `/sitemap.xml` 含 `/blog`、`/docs` 注册根(3.1 运行时实证) |
| MF CORS | zone-content 8108 / zone-marketing 8112 / default-site 8184 的 `/mf/shell/mf-manifest.json` 带 Origin 拉取全 **200 + `Access-Control-Allow-Origin: *`** |
| 导航 | header 内 Blog/Docs/Products/Use Cases/Pricing/Components **6/6**(首页正文亦含这些词,断言必须限定 header 作用域——本次复测教训) |
| 首页横幅/主区 | SSR 主区非空渲染(evidence/ref-home-en.png、ref-home-zh.png) |
| 水合(默认站·经 Portal) | 移动视口菜单按钮点击 `aria-expanded` false→true(React onClick 生效,evidence/ref-home-mobile-menu.png) |
| 水合(zone-content·经 Portal) | `/design-system-demo` 主题切换连点至 `html.dark` 生效(evidence/ref-demo-dark.png);主题切换按钮只在该演示页,不在站点 chrome(首页无此按钮是设计如此) |
| 导航点击 | header 点 Blog → `/en-US/blog` 列表渲染(evidence/ref-blog-en.png) |
| 浏览器健康 | pageerror = 0;无 CORS 报错 |

## Phase B 启停联动(单行,纯数据变更)

| 检查 | 结果 |
| --- | --- |
| 停用 `zone-marketing-pricing` | TTL(60s)收敛后 `/pricing` **404**、header 导航失去 Pricing;对照 `/products` 仍 200 |
| 重新启用 | `/pricing` 恢复 200、导航恢复 |

## Phase C 最小组合(13 行全停 = 不带可选业务)

| 检查 | 结果 |
| --- | --- |
| 分发收敛 | `/en-US/blog` 404(TTL 收敛) |
| `/` 语言契约 | 307 → `/en-US` → 200 |
| `/blog/x` | **307 → `/en-US/blog/x` → 404 落壳**(本地化 not-found,evidence/min-blog-404.png)——split Phase 2 契约保持。注:首次联测曾在缓存过渡态观察到直接 404,收敛后稳定为 307 跳 |
| `/products` | 404 落壳 |
| header 导航 | **0 个业务链接**(导航缓存滞后于分发 TTL,轮询收敛后清空) |
| 恢复 | 13 行重新启用:分发矩阵回归 200,header 导航 6/6 恢复,DB 复核 13/13 enabled |

## 边界与说明

- 浏览器级验收在 dev 模式经 Portal 完成;生产构建形态由 `packages/default-site/scripts/acceptance.mjs` 的隔离组合覆盖(可选业务检查在未注册时 SKIP)。
- 断言口径修正记录(不掩盖过程):导航断言必须限定 `<header>` 作用域(首页正文动态渲染器含同名文案);hreflang 属性名大小写不敏感(React SSR 输出 `hrefLang`);主题切换不在站点 chrome。
- 驱动脚本为一次性验收物(/tmp),未入库;可重复部分是 `examples/zone-businesses/provision.mjs`。
