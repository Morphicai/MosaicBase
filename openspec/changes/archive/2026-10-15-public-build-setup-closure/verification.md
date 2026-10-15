# Verification

2026-10-15，Setup 独立功能板块。验收范围为正式 Core 入口的 production 进程、真实 Redis、全新 SQLite/local 目录和 production 新后台；不写已有体验库，不借用任何本机 .env 或固定测试账号。

## 修正与证据

- 匿名 preferences 原来在 user/me 之后，未安装/未登录时语言切换返回 401；移到认证前但保留 Origin、JSON 和语言枚举验证，故障时仍能切换本地界面。
- BFF 的通用 pickStrings 会 trim 口令，初始化和登录均改为原样传递密码；其它字段仍 trim，既有可选空字段省略机制保留。可选邮箱留空不是原缺陷。
- Setup 增加确认密码，不一致不发写请求；请求失败清理两处密码、保留非敏感输入。重复安装跳转已安装的登录页。
- 真实 main 路径原来未执行迁移，空库能显示未安装但服务目录/业务表不存在；在 bootstrap/监听前调用现有 runMigrations，迁移不生成安装记录。
- test:e2e 接回现有 foundation-acceptance，新增 test:setup，避免保留不可运行的旧 Playwright 入口。

## 实际检查

- 后台 BFF 行为 17 项通过；Core Setup/状态 SQLite 集成 9 项通过。
- Core build、后台 production build、后台 typecheck、check:admin-ui、check:docs、diff 检查通过。
- production Setup 浏览器 12 项通过：空库迁移与未安装状态、匿名中英切换保留输入、确认密码阻断、360px、受控503失败保留姓名并清理双密码、非法输入不安装、可选姓名/邮箱留空、自设管理员、重复安装409、随机实际验证码且错误码拒绝、正常密码/HttpOnly Cookie、重启保持安装及会话、退出后匿名切回中文。
- 验收直接从页面生成的验证码图片输入；TEST_MODE=false、BYPASS_CAPTCHA=false、NODE_ENV=production。源站不暴露验证码答案或读取后门。口令包含首尾空格，实际登录证明传递未经变形。
- 综合 UI 回归 32 项通过，含已有词条SDK/C端SSR、本地中英、shadcn键盘/表格、延期业务不出现及只读拒绝；已查看Setup英文窄屏、登录中文窄屏截图。

Setup 结果与截图：系统临时目录 mosaic-setup-qWyDAo；综合回归：mosaic-foundations-X14fLz。结果不含密码、令牌或 Cookie 值。独立进程/Redis 容器与私有数据库/日志清理，Next 生成文件恢复。

## 范围与限制

本轮验证的是 production Core + production Admin 与独立 Redis，不是三镜像完整 Docker/Compose 空卷部署，也未验收所有数据库/CPU组合。真实验证码步骤需要读图输入，命令会输出图片和临时答案文件路径。既有数据库迁移仅使用其现有版本化机制，本次实际执行为 SQLite。

Setup 为部署者专用管理API/BFF，不新增到公开 C端业务SDK。后续顺序固定为其它后台板块/API/SDK验收 → C端基座参考应用与独立扩展 → 应用开发Skill，不能将计划视作已交付。AI翻译、备份和延期业务继续延期。
