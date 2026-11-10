# Tasks

## 1. 命名归位(波 1)

- [x] 1.1 默认站改名:`packages/mosaic-site` → `packages/default-site`,包名 `@mosaic-base/reference-site` → `@mosaic-base/default-site`;portal 依赖与内嵌 resolve 串、jest 映射、fixture、部署脚本、compose/Dockerfile 引用同步(验证:rg 无 reference-site 残留[除 docs/history 与本变更历史叙述];portal 测试 5/5 绿,默认站 47/47 绿)
- [x] 1.2 shell-consumer 改名:`examples/mosaic-shell` → `examples/shell-consumer`,`@mosaic-base/shell-example` → `@mosaic-base/shell-consumer-example`;workspace/端口文档/脚本引用同步(验证:check:ports 绿;示例运行身份 `shell-example` 服务 key 按"服务 key 不动"边界保留)
- [x] 1.3 术语与文档债:根 CLAUDE.md 运行时表修正(Portal 无页面/default-site/zone 分列);NAMING.md 补默认站/shell-consumer 行(验证:check-docs 307 文档/1120 引用全绿)

## 2. 应用合并(波 2)

- [x] 2.1 zone-content 骨架:zone-blog `git mv` 为 `packages/zone-content`(包名/描述/端口 8108 不变);next.config assetPrefix 定为 `/blog-static`(验证:tsc 绿)
- [x] 2.2 docs 页面集迁入:zone-docs 的 `app/docs/**`、`components/docs/**`、内容测试迁入,布局隔离(Header 无 Footer 语义保持,`(docs)` 路由组);zone-docs 包删除(验证:content.test 4/4,next build 32 路由绿)
- [x] 2.3 演示收拢:默认站演示页迁入 `(site)` 组;zone-activity 页面+signup 迁 `activity/`(全路径路由,URL 不变);zone-activity 包删除、种子行移除(TS+SQL,revision 2026-11-08.1);默认站瘦身为纯默认站(验证:双侧 next build 绿、种子 4/4、deploy-files 19/19)
- [x] 2.4 注册与部署面(代码面:13 行注册清单入 zone-businesses README、port-allocation 8108/8112、Dockerfile/manifest/MF 整合、provision 脚本改 9+4 行;2026-11-10 收尾:配方落成 `examples/zone-businesses/provision.mjs` 幂等脚本,复跑零写入[revision 快照 diff 为空];双组合联测见 4.2 与 verification.md)
- [x] 2.5 zone-marketing 不动确认 + agent-service 挂起标注(TASKS 遗留行)(验证:marketing 包零改动,仅 Dockerfile 注释对齐)

## 3. sitemap 与分工钉死(波 3)

- [x] 3.1 sitemap 注册根聚合:buildSitemap 增 zoneRoots(注册投影,私有/调试图径剔除),静态子页随根启停;默认站 sitemap 接 fetchZoneRoots(验证:sitemap 测试新增含/不含 /docs 对比与私有路径剔除,171/171)
- [x] 3.2 分工表与边界固化:五行分工表 + 保留路由 + `/embed` 留白 + MF 货架表述(每应用一份,非单点)写入 ARCHITECTURE.md(验证:check-docs 绿)

## 3.5 拆分遗留修复(2026-11-08 裁决)

- [x] 3.5.1 `/components` 移出 DEBUG_PREFIXES:它是 zone-marketing 正式营销页(导航 menuTitle),却被当调试页屏蔽(robots Disallow、生产 proxy 404、sitemap 剔除)——拆分时迁走了页面没迁走屏蔽标记。移出后 robots 可索引、sitemap 经注册根收录;三处测试同步(private-paths/robots/sitemap),site-kit 172、default-site 47 全绿

## 4. 验证与收尾

- [x] 4.1 严格校验:check-docs 304/1116、check:ports/licenses(37 包)/packages(40 包)、openspec validate 89 项、git diff --check 全绿;site-kit 171、default-site 47、zone-content 4、portal 5、gateway 13、seed 4、registry 55、deploy-files 19 全过;zone-content/default-site next build 双绿(32+10 路由)
- [x] 4.2 运行联测:双组合(最小+参考)复跑完成(2026-11-10,25 项检查全绿:分发矩阵 12 路由、bare 307、hreflang、sitemap 聚合、MF CORS×3、header 导航 6/6、双应用水合、启停联动、最小组合 404 落壳与导航清空、恢复回归);过程中修复 Portal Upgrade 隧道 Origin 转发导致 dev 水合卡死(ingress 7/7);截图证据入 [verification.md](verification.md) 与 evidence/
- [x] 4.3 文档同步与归档(2026-11-10):主 spec 同步(portal-content-rendering 增 sitemap 聚合两条;新建 c-end-page-namespace 主 spec——拆分基础契约随 split-c-end-business 归档并入)、TASKS 移除本变更行、地图核对(c-end-app-map-detail 已带合并注记、frontend-app-map 无旧名,无需重绘)、openspec archive
