# Design

## Context

管理后台先完善、API/SDK 随模块验证；之后才迁移 C 端并验证扩展应用，最终沉淀扩展 Skill。Setup 是第一个板块。

## Goals / Non-Goals

完成真实空库 → 中英文安装 → 自设管理员 → 正常验证码登录 → 重启不重装。当前不重构 C 端基座，不实现应用 loader 或 Skill，不增加匿名业务管理接口。

## Decisions

1. preferences 是匿名界面偏好写入，不依赖 user/me；仍检查 Origin、JSON 类型、locale 枚举，host-only Cookie 保持 HttpOnly/SameSite。
2. Setup 确认密码仅用于界面防误填，不送 Core；可选空字符串省略，密码原样保留，其它展示字段去首尾空白。
3. 生产验收使用真实 main 入口、production 配置、独立临时 SQLite/local 存储、临时 Redis 与随机秘密，不设置 TEST_MODE 或验证码绕过，不依赖已有体验数据。验证码由当前浏览器图片输入；不将答案、口令或 Cookie 写入结果。
4. 每块闭环包含界面、API、适用的 SDK/文档、权限/失败、实际回读。Setup 不暴露到业务客户端 SDK，后续内容/认证/词条各 SDK 分别验收。

5. Core 真实启动路径必须在 bootstrap 和监听前执行现有 TypeORM 迁移；夹具提前手动迁移不能替代该路径的验证。迁移完成只生成结构，不写安装记录。

## Risks / Trade-offs

真实 production 进程验收不等于 Docker 空卷已通过。本机已启动容器运行时供独立 Redis 使用；完整平台镜像/Compose部署板块仍需专门验收。已有站点和开发秘密配置不进入验收环境。
