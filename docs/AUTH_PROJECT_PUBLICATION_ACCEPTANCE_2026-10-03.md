# 项目登录发布自动验收

日期：2026-10-03。环境：当前 dev，API 8084、管理后台 8082、Portal 8086。变更基点：main `95c89c0`。

## 问题与修改

公开 API 已有七条发布路径，但项目表只允许 `google/password/federated`，隐藏了 Apple、Microsoft、Kakao。预览还错误要求 `signIn=passed`，与试登录可选的发布规则冲突。新增回归测试在修改前确实失败。

- 项目表直接展示 summary 返回的标准可见 Connection，包括未发布/暂停路径和任意适配器类型，提供可复制的唯一 ID。
- 配置检查与可选试登录分列；发布、取消发布后重读服务端配置。
- 有效按钮预览使用所选 Realm 的 public-config，与 API/SDK/C 端共用准入、名称和顺序；切换项目时忽略旧请求，读取失败显示错误。
- 真实验收又发现相同排序号的差异：后台按数据库返回顺序，默认 Auth UI 按 ID 排序。服务端公开清单统一按 `displayOrder`、`connectionKey` 排序，配置版本不再受同序项数据库顺序影响。
- 清理“验证后才能发布”和只描述 Google 的提示；无数据库结构改动、回填、旧接口别名或供应商名称兼容分支。

## 当前 dev 的自动闭环

使用 [`auth-project-publication-e2e.mjs`](../scripts/auth-project-publication-e2e.mjs)，CLI 读写真实 Gateway，Playwright 操作真实后台和 Portal，无接口 mock。

验收选择已有 Supabase Apple 路径，`signIn=pending`，未要求第三方试登录：

1. 保存当前全部绑定状态，临时以 `sessionAction=pause` 取消此路径发布。
2. 管理表保留对应唯一 ID，API、SDK、SSR SDK 和 Portal 不暴露它。
3. 在来源页面打开“发布到项目”，填写展示名称与顺序并发布。
4. CLI 核对绑定持久化；项目表显示已发布和未试登录，预览与公开配置一致。
5. 刷新后台页面后仍显示正确；SDK/SSR 与 API 配置一致，Portal 的全部 redirect 按钮名称、唯一 ID、顺序一致。
6. 从项目表取消发布，验证预览/API/SDK/SSR/Portal 同步移除，管理行仍保留。
7. finally 恢复原名称、顺序、默认状态及发布开关，对比全部绑定与执行前完全一致。

实际结果：`status=passed`、`optionalTrialPending=true`、`originalBindingsRestored=true`、`upstreamSignInTested=false`。

本地结果和阶段截图位于忽略目录 `.dev/auth-acceptance/project-publication/`。截图中的“自动验收”后缀是临时名称，执行结束已恢复。真实操作保留审计日志；没有修改供应商凭据、来源开关、用户账号或身份，没有撤销既有会话。

管理端使用当前 dev 的短期本地验收 actor，真实 Gateway 校验现有管理员及权限；本轮不声称验证了管理员密码登录。脚本也可复用正常 CLI 登录得到的管理员 actor。

## 可复用命令

先启动现有 dev 服务，准备有效管理员 CLI actor（登录方式见 [CLI 说明](../packages/optimus-cli/README.md)），并构建 SDK：

```sh
pnpm --filter @optimus/auth-sdk build
AUTH_E2E_ADMIN_ACTOR=admin pnpm test:auth-project-publication-e2e
```

脚本默认选择已有命名项目绑定且配置通过、尚未试登录的 Supabase 路径。也可用 `AUTH_E2E_CONNECTION_KEY` 指定路径。必须已有绑定和来源，便于完整恢复；Portal 必须使用与 `AUTH_E2E_REALM_KEY` 相同的项目。

可覆盖的配置：`OPTIMUS_CLI_ORIGIN`、`AUTH_E2E_ADMIN_ORIGIN`、`AUTH_E2E_PORTAL_ORIGIN`、`AUTH_E2E_ADMIN_ACTOR`、`AUTH_E2E_REALM_KEY`、`AUTH_E2E_CONNECTION_KEY`、`AUTH_E2E_BROWSER_CHANNEL`、`AUTH_E2E_ARTIFACT_DIR`。仅允许本机 dev 地址。复用现有 CLI 和 Playwright，不接入 CI，不创建隔离数据库或场景框架。

## 定向检查与边界

| 检查 | 实际结果 |
| --- | --- |
| 后台 workflow | 14 tests 通过，含任意类型、可选试登录、项目切换、延迟旧响应、写入刷新及读取失败 |
| Auth Runtime | 19 tests 通过，含同排序号与配置版本稳定性 |
| 当前 dev 的 CLI + 浏览器流程 | 发布、持久化、刷新、取消发布、API/SDK/SSR/Portal 展示及原配置恢复通过 |
| 管理后台 production build | 通过 |
| API production 配置 TypeScript | `tsc -p tsconfig.build.json --noEmit` 通过 |

全量 `tsc --noEmit` 仍遇到现有测试依赖 `fast-check@4.10.1` 的新语法与 API TypeScript 版本不匹配；本次没有升级依赖。后台 Jest 有 React `act` 提醒，行为断言全部通过。

本轮验证发布和展示闭环，没有执行 Apple/Microsoft/Kakao 上游账号授权、回调或业务会话。真实第三方登录由开发者按需保证；它不再阻塞项目发布。邮箱/OTP/匿名等尚未实现的输入或挑战 Runtime 仍属于后续独立任务。
