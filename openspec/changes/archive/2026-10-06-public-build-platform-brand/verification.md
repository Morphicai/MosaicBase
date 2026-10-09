# 品牌验收

日期：2026-10-06。范围是当前工作区的品牌变更，基于 main 的 `4d44266`；尚未公开发布。

- Morphix Foundation 资产已确定为主图形；Morphix Platform 字标、浏览器图标、Foundation 的 32/64/128/256/512px PNG 与 ICO 已接入，预览图人工检查通过。不再创建新的 Logo 变体。
- 官网名称来源、默认站点、安装示例、登录、静态文案与过渡旧后台使用 Morphix Platform。部署者的已保存名称没有被覆盖；本机原有站点仍叫 Morphix，这是已有配置，不是产品名称常量。
- 前端 14 suite / 136 测试通过；API 的 site-contract、site SQLite、setup SQLite 与 seed 四个 suite / 41 测试通过。
- `optimus-next` 和 `optimus-ui` 生产构建退出码 0。已有 Browserslist/baseline-browser-mapping 过期数据警告仍存在，未据此更改依赖。
- Chrome 浏览器在 360/768/1440 检查文档入口：品牌正文可见，页面无横向溢出。窄屏文档导航改为可操作的页面选择器。登录页面产品名可见。
- 自定义站点名称与 Logo 对元信息、图标和 manifest 的覆盖由测试验证。移除 Next 自动 icon 文件，避免它覆盖管理员指定的浏览器图标。
- 官网接线变更已同步正式规范并归档。本变更收尾时执行文档检查与 strict 规范检查。

本次未重跑 API 全量、Docker 或公网演示。站点数据、密钥与身份标识没有被迁移或重置。品牌使用与版权主体的正式声明仍由 T10 承担。
