> 历史记录：本文件保留文档整理前的过程、判断和限制，不能作为当前进度或启动指南。当前入口见 [现状总览](../../public-build/CURRENT_STATE.md) 和 [后台实现与验证清单](../../public-build/ADMIN_FUNCTION_VERIFICATION.md)。

# C 端数据接线验收记录（`public-build-portal-data-wiring`）

> 记录日期 2026-10-06。变更见 `openspec/changes/archive/2026-10-06-public-build-portal-data-wiring/`。
> 数据接线已实施并验证。静态显示名集中化已完成；随后用户确定 Mosaic Base，品牌资产与名称统一见当前品牌指南。

## 1. 结论

C 端首页、博客列表与详情、页头页脚、元信息、sitemap、robots 都已从站点配置与已发布文章驱动，
语言前缀 URL（`/{语言}/…`）生效。全新库端到端 29 项检查全部通过；全量测试无新增失败。

## 2. 视觉比对（任务 8.1）

截图在 `screenshots/portal-wiring/`：`before-{360,768,1440}.png` 取自基线提交 `0f782f9`（旧 C 端，同一 API），
`after-*` 取自现在（`/en-US`，全新库的默认站点配置）。视觉语言一致：同一套 Hero 渐变、黑色胶囊按钮、
卡片网格、深色页脚；360 宽下版面正常。

**差异清单（比任务预期的"统计区移除 + 功能区块变化"更多，逐项如下）：**

| 区域 | 之前 | 现在 | 原因 |
| --- | --- | --- | --- |
| 统计区 | 10K+ / 100+ / 99.9% / 24/7 | 移除 | 无来源的数字（PB-14） |
| Hero 文案 | "Build Something Amazing" 通用兜底 | 取自站点配置 | 配置驱动 |
| Hero 次按钮 | "Get Started" + "View Docs" 两个 | 只有配置里的一个主操作 | 契约只有一个 `action` |
| 核心功能 | 6 张卡 | 6 张卡，**换掉其中 3 张** | 见下 |
| 技术优势（4 项） | 有 | 移除 | design D4：平台技术栈宣传，不进默认配置 |
| 未来能力（6 项，Coming Soon） | 有 | 移除 | 把规划写成已有功能，违反 PB-14 |
| **Use Cases 区块** | 有 | **移除** | **设计文档未明确提到，属于本次的额外取舍，见 §5** |
| **"Ready to Start" CTA 区块** | 有 | **移除** | **同上；其两个按钮之一指向不存在的 `/contact`** |
| 区块标题与副标题 | "Powerful Core Features" 等 | 无 | 契约没有承载区块标题的字段 |
| 页头 | "Optimus"，Products / Use Cases / Blog / Docs | 站点名与导航取自配置，默认 Home / Blog / Docs；新增语言切换 | 配置驱动 |
| 页脚 | 四栏链接、4 个社交图标（链接全是 `#`）、/privacy 与 /terms（页面不存在）、写死的联系邮箱 | 站点名 + 配置里的说明文字与链接 + 版权行 | 这些都没有配置来源或不是真实入口 |

核心功能卡片换掉的三张：AI-Driven CMS、Visual Editor（拖拽页面构建器）、Roundtable Development。
前两项描述了仓库里没有的能力；第三项是泛泛的生态宣传。取而代之的是仓库里确实存在的：
认证与权限、SDK 与命令行、面向 Agent（服务目录供 Agent 发现工具）。保留的三张：动态内容中心、
微前端、短链接。（`3.2` 的提交说明里写成"换掉两张"，实际是三张，以本表为准。）

## 3. 全新库端到端（任务 8.2）

环境：全新 SQLite 空库，23 个迁移全部执行；Setup、管理员登录、全部管理端写入都经 `optimus` CLI；
公开侧结果取自原始 HTML 与 `sitemap.xml`。覆盖验收表 A-02（内容发布）、A-04（网站配置）、A-05（多语言）的官网侧。

```
=== A-02 内容发布（CLI 写，原始 HTML 读）
    $ optimus api call POST /api/category  → HTTP 201 code=200
    $ optimus api call POST /api/article  → HTTP 201 code=200
    [PASS] 草稿：详情 404  (404)
    [PASS] 草稿：列表不含标题
    $ optimus api call POST /api/article/3/publish  → HTTP 201 code=200
    [PASS] 发布后：详情 200 且 HTML 含正文  (200)
    [PASS] 发布后：列表 HTML 含标题与详情链接
    [PASS] zh-CN 列表不含英文文章（不回退）
    $ optimus api call POST /api/article/3/archive  → HTTP 201 code=200
    [PASS] 撤下后：详情 404  (404)
    [PASS] 撤下后：列表不含标题
    $ optimus api call POST /api/article/3/publish  → HTTP 201 code=200

=== A-04 网站配置（只改 en-US 文案）
    $ optimus api call GET /api/site  → HTTP 200 code=200
    $ optimus api call PUT /api/site  → HTTP 200 code=200
    [PASS] 保存成功
    [PASS] en-US：站点名
    [PASS] en-US：导航新标签带语言前缀
    [PASS] en-US：页脚文案
    [PASS] en-US：<title> 用 SEO 标题  (Acme Press — stories)
    [PASS] en-US：meta description  (Stories from Acme.)
    [PASS] zh-CN 页面元信息不受影响
    [PASS] zh-CN 站点名未变
    [PASS] 公开响应不含存储形状与审计字段  (['copyMissing', 'description', 'enabledLanguages', 'footer', 'home', 'language', 'logoUrl', 'name', 'navigation', 'publicUrl', 'seo'])
    $ optimus api call PUT /api/site  → HTTP 400 code=400
    [PASS] 带未知（秘密）字段的写入被拒  (400)

=== A-05 多语言（译文分别发布、缺失译文、sitemap）
    $ optimus api call POST /api/article  → HTTP 201 code=200
    $ optimus api call POST /api/article  → HTTP 201 code=200
    $ optimus api call POST /api/article/4/publish  → HTTP 201 code=200
    [PASS] 只发布中文：zh 200，无 hreflang 与译文入口
    [PASS] 只发布中文：html lang=zh-CN  (zh-CN)
    [PASS] 只发布中文：en 404，不回退中文  (404)
    [PASS] sitemap：含中文文章，不含未发布的英文译文
    $ optimus api call POST /api/article/5/publish  → HTTP 201 code=200
    [PASS] 两种都发布：zh hreflang 互指，slug 各自不同  (['en-US', 'zh-CN'])
    [PASS] 两种都发布：文章页有译文入口，指向英文 slug
    [PASS] en 200 且 html lang=en-US、canonical 指向自己  (http://localhost:8086/en-US/blog/hello-there)
    [PASS] sitemap：中英文都在且互指 alternates
    $ optimus api call POST /api/article/5/archive  → HTTP 201 code=200
    [PASS] 撤下英文：en 404  (404)
    [PASS] 撤下英文：zh 仍 200，译文入口与 hreflang 消失
    [PASS] 撤下英文：sitemap 去掉英文条目与 alternates
    [PASS] 未启用语言：404

RESULT: ALL PASS
```

**未覆盖**：封面图上传与草稿预览（CLI 没有 multipart 上传，预览是后台功能）；后台界面操作。
这两项留给新后台（T03 起）与 T02 之后的浏览器验收。

## 4. 测试（任务 8.3）

| 范围 | 结果 |
| --- | --- |
| `optimus-api` 全量 119 个 spec（绕过白名单） | **937 通过 / 17 失败**；基线 917 / 17。失败集合与基线**完全一致**（同样 11 个 suite） |
| `optimus-api` 默认白名单（现 106 个 spec） | 870 通过，0 失败 |
| `client-sdk` | 17 / 17 |
| `optimus-next` | 12 个 suite、131 个测试全部通过 |
| `optimus-next` 生产构建 | `pnpm build` 退出码 0，无警告 |

注意：跑全量时不要导出 `NODE_ENV=e2e`——`storage-path.utils.spec` 期望环境是 `dev|test|production`，
导出后它会"新增失败"，那是运行方式造成的，不是回归。11 个基线失败 suite 仍未判定根因，见 `BASELINE.md` §6.2。

## 5. 需要你知道的取舍与遗留

1. **首页比以前短得多。** 除统计与"未来能力"外，Use Cases 与 CTA 区块也没有保留（设计只明确了前者）。
   若想要回，需要先决定它们的数据放哪（契约目前只有 `highlights` 一组），不要再写回硬编码。
2. **页脚大幅简化**（见 §2）。
3. **sitemap 是 O(文章数) 个请求**（要逐篇读详情才知道已发布译文），并发受限，只有一种语言时跳过。
   首版规模可以接受；文章多了再给它加缓存。
4. **`articleService` 保留**：开发用的 `api-examples` 页仍在调用，只删了 `app/news/*`。
5. **默认 `seo.imageUrl` 改为空**：原值 `/social-preview.png` 仓库里并没有这个文件。没有社交预览图时
   不输出 `og:image`，卡片类型为 `summary`。需要预览图的人在站点配置里填。
6. **5.6 已收尾**：静态页显示名集中化完成。随后正式名称确定为 Mosaic Base，参见 [品牌指南](../../BRAND.md)；本记录的原始截图仍对应接线验收时的版本。
7. 开发期的观测脚本标签里还有 "Optimus C端门户"（`HarnessScript` 的 `displayName`），那是内部标识，生产构建不渲染。
