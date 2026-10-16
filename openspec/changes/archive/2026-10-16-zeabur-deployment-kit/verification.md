# Zeabur部署准备验收

日期：2026-10-16。源码基准：`e09cf914790148f1795f275e881627cc7cdd3d3a`及本变更。范围是三个Docker构建入口、启动校验、私网调用与空卷运行；没有创建Zeabur项目或发布镜像。

## 构建

在本机OrbStack的Linux arm64 Docker环境中，以仓库根为context，通过Buildx Bake构建并加载`Dockerfile.core`、`Dockerfile.portal`、`Dockerfile.admin`，三个最终构建均退出0。Node22.23.3、pnpm9.15.4及冻结锁文件沿用根Dockerfile；Core生产依赖和两个Next standalone均成功打包。

| 镜像 | 本地镜像ID |
| --- | --- |
| mosaic-zeabur-77592764-core:local | sha256:58452ad19839827a7a6be06b496ddd12d1a68195a99da36ec77924623851e1d5 |
| mosaic-zeabur-77592764-portal:local | sha256:a2ec94e7841f371e025f1f09a3f681dbd947153be5aa3b0e7fb3a532b9d532c5 |
| mosaic-zeabur-77592764-admin:local | sha256:824724dbe8556aa673cc14d97984a286a19f0bd8fb7fbf1cab1c6654c5ad7568 |

这些是本地测试标签，不是可拉取的公开制品。逐镜像读取校验器文件并核对SHA256与最终源码一致，排除了首轮构建尚未包含最后配置调整的镜像。

## 隔离运行

使用新建的独立Docker网络、Redis7.4.11及Core数据卷。测试配置和口令全部临时生成，没有读取本机环境文件、体验库或登录会话。主链使用production，关闭DB synchronize、TEST_MODE、验证码绕过及延期备份。

| 检查 | 真实结果 |
| --- | --- |
| 缺少配置 | 三个镜像启动均退出1，包含缺失MOSAIC_PREVIEW_SECRET字段；单元用例另外校验不输出已提供秘密 |
| 空卷权限 | 使用volume-nocopy禁止从镜像复制权限，启动前确认/data为UID0且目录为空 |
| Core迁移/端口 | PORT=18084，/api/setup/status返回200、databaseStatus.connected=true、isInitialized=false |
| 应用身份 | 从/proc/1/status读取Core、Portal、Admin的实际PID1，UID均为1000；不是用docker exec的默认用户推断 |
| 前端端口 | Portal=18086、Admin=18090，两个/api/health均返回200 |
| 私网与Setup | Admin经私网Core获取未安装状态；/setup渲染表单；携带已配置Origin的/api/setup实际创建站点和独立管理员，状态变为已安装 |
| C端消费 | Portal /en-US返回实际Setup站点名；/docs?locale=en-US返回正常文档HTML |
| Redis与验证码 | Admin /api/captcha返回真实验证码ID与SVG，未使用测试绕过；本次没有执行验证码登录 |
| 写权限与保留卷重建 | 以UID1000在/data/media写入探针文件；删除并重新创建Core容器，保留同一卷和秘密；管理员数量仍为1，站点配置全文和文件SHA256均不变，实际PID1仍为UID1000 |
| 重复安装 | 重建后再次POST Admin /api/setup，返回409 |
| 清理 | 本次四个临时容器、网络和数据卷均删除成功，没有启动或改动原体验服务 |

探针文件SHA256：`47181e337c18fde0b006cc890c58587867ec628da9663c7d94c1ff795e432d40`。它验证媒体目录写入与保留字节，不冒充本次完成真实图片上传、文章发布或授权预览的端到端复验。

## 仓库检查

- `pnpm check:zeabur`：生成一致性及7个测试通过，覆盖实际面板模板补值、供应商Redis密码、PORT、缺配置、地址、秘密不泄露和执行入口。
- `pnpm check:docs`、`pnpm check:packages`、`pnpm check:licenses`、`pnpm check:ports`通过；归档后文档检查覆盖254份文档、880处引用。
- `openspec validate zeabur-deployment-kit --strict`、`git diff --check`通过；已同步正式规范并归档，`openspec validate --specs --strict`共72项通过、0失败。
- 新增GitHub Actions验证生成文件与配置测试，不将该任务标记为云端部署验收。

## CI收尾

提交`2577942`的[Zeabur部署文件CI](https://github.com/Morphicai/morphixai-cms/actions/runs/38875027699)通过，文档、包命名与端口CI也通过。同期[迁移覆盖CI](https://github.com/Morphicai/morphixai-cms/actions/runs/38875027712)在无数据库变更时失败：服务探测函数的grep未命中返回1，触发bash -e提前退出，未生成空矩阵。

本机提取并执行真实workflow片段，复现退出1且无输出；将未命中处理放入if后，无变更、仅文档、仅Core、仅营销服务、多服务五个场景均返回正确矩阵，实际提交diff返回0及services=[]。只修复工作流控制流程，未修改模型、迁移或运行时；无需重建应用镜像。

## 未执行的边界

Zeabur端尚未验证仓库关联、实际构建环境/CPU、Redis模板版本、卷、域名/TLS、浏览器登录、认证回调、发布/预览和平台重启。没有本次AMD64或最低资源支持证据。本地HTTP请求中配置HTTPS origin只验证配置与服务调用，不是HTTPS会话验收。T11与T12继续保留未完成事实。

当前操作入口为[Zeabur指南](../../../../docs/ZEABUR.md)与[整体状态](../../../../docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)。后续正式项目按该指南从空卷Setup开始执行云端检查；无需维护者开发机数据。
