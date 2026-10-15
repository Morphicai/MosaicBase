# Proposal

## Why

Setup 是使用 Mosaic Base 的第一个独立功能板块，不能只作为登录的附属步骤。当前未登录语言偏好被 BFF 鉴权阻断，密码在 BFF 被静默去除首尾空格，需要修正并在全新 production 实例验证初始化、登录与重启。

## What Changes

- 明确 Setup 的状态、输入、确认密码、失败保留非敏感输入及完成后的登录交接。
- 安装/登录页匿名切换中英文，继续限制同源写入与语言枚举。
- 保留既有可选空字段省略规则，修正密码传递、校验与重复安装行为；保留 Core 的事务和单次安装边界。
- 正式 Core 入口在 bootstrap/监听前执行已有版本化迁移，空库不被伪装成已安装。
- 新增独立生产进程浏览器验收入口，不预填初始化记录，不绕过验证码，不写开发库。

## Capabilities

### Modified Capabilities

- `cms-self-hosted-runtime`: Setup 的输入、匿名界面语言及生命周期验收约定。

## Impact

mosaic-admin Setup/BFF、本地字典、Core Setup 调用与验收脚本。Setup 是部署者专用 API/BFF，不加入面向 C 端的公开业务 SDK。Docker 空卷与镜像的完整部署验收保持独立任务。
