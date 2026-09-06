## 1. 先定三个 Open Question

- [ ] 1.1 定 OQ1：平台自身的声明放哪个包（`optimus-api` / 单独包 / `packages/common`）。
      判据是 `optimus-ui` 能 import 到而不反向依赖 API 源码
- [ ] 1.2 定 OQ3：对账要不要区分「显式 `@Perm`」与「HTTP 推导」两类动作。
      不区分就等于把缺口 ③ 固化进声明
- [ ] 1.3 OQ2（`routes.js` 转 `.ts`）本期不做，确认后写进 design 的结论

## 2. 平台先声明（纯新增，不改行为）

- [ ] 2.1 若 `definePermissions` 的 spec 需要支持每个资源带 `purpose`，先改
      `packages/permission` 并补测试（注意 TS 4.9，不能用 `const` 类型参数）
- [ ] 2.2 按 1.1 的结论创建平台声明文件，把当前 18 个 `platform` 资源与动作写进去
      （初始值可由 `perm-snapshot` 的基线聚合得出，但**必须人工过一遍**——
      扫描器出过注释污染，`platform:backup` 就差点被写成只有 `read`）
- [ ] 2.3 逐条核对声明里的动作与 controller 实际情况，特别是只有 `read` 的
      5 个资源（activity / appointment / backup / operation-log / order）
- [ ] 2.4 跑 `perm-snapshot --check`：必须绿（此步不该改变任何角色的可访问范围）

## 3. 对账工具 perm:sync

- [ ] 3.1 实现 `--check`：声明 vs 代码实际用法，不一致非零退出
- [ ] 3.2 实现 `--write`：把差异写进声明文件；**不提供自动同步模式**
- [ ] 3.3 验证它真的会红：故意在声明里删一个动作，确认 `--check` 报错
- [ ] 3.4 验证它不会假红：注释里写一个 `@Perm("platform:xxx:yyy")`，
      确认不被当成真声明（正则必须锚定行首，同 perm-snapshot 的坑）
- [ ] 3.5 接入 CI，与 `check:perm-codes` 并列

## 4. 服务目录接收清单

- [ ] 4.1 migration：`op_sys_service_registry` 加 `declared_permissions` JSON 字段。
      **不复用 `grants`**（那是服务身份，两条独立的线）
- [ ] 4.2 注册接口接受可选的清单参数；不带清单的旧服务照常注册
- [ ] 4.3 用 `belongsTo` 校验每个码归属该服务自己的 namespace
- [ ] 4.4 验证越界被拒：让 `partner-service` 上报一个 `platform:user:write`，
      确认整份被拒绝且错误信息指出越界的码
- [ ] 4.5 验证是整体拒绝而非部分接受：10 个码里塞 1 个越界，确认另外 9 个也没入库

## 5. partner-service 走通全链路

- [ ] 5.1 在 `partner-service` 里声明它的 3 个资源与动作
- [ ] 5.2 注册时上报 `$all` 与资源用途
- [ ] 5.3 确认清单落进服务目录
- [ ] 5.4 跑 `perm-snapshot --check`：仍必须绿

## 6. 授权界面改数据源

- [ ] 6.1 新增后端接口：返回「平台声明 + 各子服务上报」的汇总资源清单（含 purpose）
- [ ] 6.2 `getGrantableCodes()` 改为读该接口，取代从前端静态菜单树推导
- [ ] 6.3 界面展示每个资源的用途描述
- [ ] 6.4 回归两条既有测试：三档正确回填、「打开不改直接保存权限不变」
- [ ] 6.5 验证子应用资源可授权：给一个角色配 `partner-service:partner` 只读，
      实际登录确认能看不能改
- [ ] 6.6 验证服务下线后其码不消失：停用某服务，确认已授予的码原样保留并有提示

## 7. 清单降级

- [ ] 7.1 `permissions.registry.json` 只留 `namespaces`（归属）与无代码资源的例外条目
- [ ] 7.2 `check-perm-codes.mjs` 的登记层改为对账声明，而非对账该文件的 `resources[]`
- [ ] 7.3 验证撞名仍被拦下：让两个模块声明同一个资源且未显式共用，确认报错
- [ ] 7.4 更新文件顶部说明，写清「这里现在只管什么、其余去哪看」

## 8. 收口

- [ ] 8.1 `PERMISSION_MODEL.html` §00 图 5：把「② 子应用还不能真正自己声明」移出「在做」
- [ ] 8.2 `PERMISSION_GUIDE.html`（面向运营）：补一句子应用资源如何出现在授权界面
- [ ] 8.3 `openspec/changes/permission-model-gaps/design.md` 的 OQ3（动作集合从哪来）
      现在有答案了，回填
- [ ] 8.4 `CLAUDE.md` 的「微服务基建四条主链路」补上权限声明这条
- [ ] 8.5 最终 `perm-snapshot --check` + `check:perm-codes` + `perm:sync --check` 全绿
