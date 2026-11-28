# 实施验收

所有操作使用独立测试数据。没有替换本地体验站镜像，也没有重置体验站数据库。

| 入口 | 验收结果 |
| --- | --- |
| `scripts/application-declarations-acceptance.mjs` | 两次从空库 Setup。无 MF 的普通页面在批准后可访问；手写与生成的 Notes 声明得到同一公开投影。只读管理员可以查询，不能批准接入或签发发现授权。 |
| Core 声明和注册表测试 | 真实 HTTP 在无访问授权时可完成发现；超时保留已读配置；停用后不再拉取。实际旧身份会被标记为待验证。覆盖 MF 两端审核、发布授权撤回、读取权限和整包切换。 |
| `packages/core/scripts/coolify-declaration-acceptance.cjs` | 本地 Coolify 4.7.3 通过真实驱动对同一提交连续部署两次。两条部署记录成功，域名及声明内容不变，实际返回的运行身份不同且分别与对应尝试匹配。临时应用和短期 token 已清理。 |
| `scripts/developer-kit-acceptance.mjs` | 8 项检查通过。两个新建的仓外项目独立安装、构建和编译类型；普通消费者只生成应用声明，发布方还生成两端的版本化制品。生成目录不含 `registration.json`、`mosaic-app.json`。 |
| `scripts/application-declaration-image-acceptance.mjs` | 独立生产容器只安装运行依赖，能够读出应用声明及两端 MF 制品，并校对索引内的摘要。 |
| `scripts/mf-registry-acceptance.mjs` | 使用临时生产 Notes 容器、全新 Core/Portal，以及通过 Developer Kit 仓外构建的独立 Next 工作台。Chromium 登录写入真实笔记；第二个登录用户不能读取、修改或删除。工作台在并发 SSR 中只返回当前用户的笔记，并从对应 Browser 制品读取同一数据。 |

运行身份与仓库提交、常驻域名和健康状态分别核对。真实供应商试验验证身份注入和回读；旧响应滞留的分支由可控制的 HTTP 测试复现。

Notes 验收记录的实际选用版本与摘要：

| 工作台动作 | 版本 | 注册表修订 | Browser SHA-256 | Node SHA-256 |
| --- | --- | --- | --- | --- |
| 初次选用 | 1.0.0 | 7 | `ff7a161050af0fc05cf2cee15c2ea997d16e4eba3583d815c30cfb747c4ae79f` | `d94cecfb7a262d094298dd1698c517b0ba48be00ad349214a68d0a144fb54ec9` |
| 整包升级 | 1.1.0 | 8 | `dfe29eff97f78e7aa4c0d6020af33a154769c6652fd8da0c40d09fae6622d5e7` | `fab899d87f77fd2e0cb66cbb1f21ed4dc8570d7a7bf6c420d74c32dc1e0cce36` |
| 整包回滚 | 1.0.0 | 9 | `ff7a161050af0fc05cf2cee15c2ea997d16e4eba3583d815c30cfb747c4ae79f` | `d94cecfb7a262d094298dd1698c517b0ba48be00ad349214a68d0a144fb54ec9` |

`1.1.0` 是独立构建的候选。两端实际读取的笔记标题出现升级标记，回滚后标记消失，SQLite 中原始标题和正文保持不变。Portal 的公开说明始终对应当前选用修订。撤销发现授权后，已生效版本继续可读；撤销消费凭据后，旧 Node 资产地址也拒绝读取，工作台重启后明确显示能力不可用。停用 Notes 后，业务 API 和公开说明返回 404。测试结束后临时 Notes 容器已退出。
