# Verification

2026-10-15，Portal基座参考应用SDK接线。临时Core/SQLite、当前production后台与独立Portal，未修改体验库或部署环境。

- SDK25项通过；新增实际HTTP200业务失败但data合法的站点/文章拒绝，已有语言/并发/404/故障/缓存回归。所有仓库fixture按成功信封同步。
- Portal21套件219项、生产构建及类型通过。公开读取测试改用真实HTTP上游和真实业务SDK，验证语言/分页/slug编码、形状/信封错误、无Cookie和完成后重新读取；React请求memo保持应用边界。Jest27按Node解析axios的CJS入口，未修改运行时依赖或虚构别名。
- 内容production浏览器25项：`mosaic-foundations-7tlHEC/result.json`；新增原始SSR的v1/草稿隔离、v2真实正文/canonical、旧slug404与sitemap更新，保留译文/预览/权限与编辑器宽度回归。
- 认证production浏览器37项：`mosaic-foundations-CGzYyI/result.json`；实际供应商托管登录/Portal/AuthSDK、资料重新读取、网络失败保留字段并恢复、退出后身份为空且受保护SSR重新要求登录，未请求合伙人/积分或显示死演示链接。之后重新登录，原吊销/删除等完整场景仍通过。
- 站点23项：`mosaic-foundations-1exrQB/result.json`；词条21项：`mosaic-foundations-1SmRNt/result.json`；媒体29项：`mosaic-foundations-6J3nMC/result.json`。保留当前品牌/SEO/多语言/SSR与CSR独立消费、发布媒体真实字节和权限。
- 逐张审核英文文章页与资料页截图；站点/词条/媒体的中文窄屏与主题沿各自真实场景复验。当前Next返回相对Location也是合法站内重定向，旧测试改为按Portal origin解析，仍检查实际状态/目标路径；未放宽产品重定向规则。

范围：应用公开内容与身份消费者改用SDK，不代表第二个应用数据持久化、module loader、完整C端固定文案双语或Docker候选已交付。个人资料为读取和认证动作，不新增编辑/换绑/恢复承诺。既有API全库类型债务及真实云授权/投递限制保留。
