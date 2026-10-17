# P2：后台MF配置与真实生效验收

日期：2026-10-17。基准为P1提交4532384及本阶段工作区；最终提交由Git追溯。范围仅P2配置管理/持久化/消费者接入，P3真实Auth、P4站点迁移、P5业务和P6生产组合不由本记录替代。

## 已交付

- 独立MF模块/应用配置表及TypeORM迁移：key/appId唯一、分端映射、owner、原子保存、引用中模块删除/target变更冲突。配置不复用通用字典或Gateway版本系统。
- 管理CRUD复用platform:service:read/write；公开bootstrap只投影当前应用browser模块。Node bootstrap同时校验服务身份、显式shell-config:read grant和owner，并返回同批分端配置。grant不加入first-party默认授权。
- 服务工作区“MF 与应用”区域使用官方shadcn组件、中英词典；条目维护、应用映射、启停、删除冲突和失败恢复可操作。保存期间禁用输入/防重复提交/Escape关闭，不显示虚假的运行成功。
- 最小Next宿主移除P1手写默认映射，启动时调用正式Node bootstrap；SSR首次水合使用同批browser映射，显式Restart application调用公开bootstrap。新增自定义词条与extra示例MF验证替换/扩展，无Shell重建。

## 实际验证

| 检查 | 结果与范围 |
| --- | --- |
| Core build | 通过，当前AppModule、迁移/控制器有真实编译产物 |
| SQLite迁移/配置定向测试 | 4通过：唯一/校验/原子拒绝/引用冲突、连接重启、owner/停用、并发读取 |
| Federation＋ServiceRegistry＋ServiceToken回归 | 3套件69测试通过，沿用现有服务身份行为 |
| MySQL8.4一次性容器 | 新表迁移、唯一性、错误target原子拒绝、引用冲突、并发保存/删除无悬空引用、连接重启与未引用删除通过；不是完整Core/MySQL组合验收 |
| Admin类型/单测 | 类型通过；32测试通过，含BFF路由白名单、读写/Origin拒绝及409消息保留 |
| 后台与最小Next production构建 | 通过，后台使用独立.next/federation-p2目录 |
| 真实Core＋后台＋最小消费者 | 16组浏览器/API/MF检查通过，详见下节 |
| 可复现安装 | pnpm frozen-lockfile独立执行通过；修复P1锁文件重复映射，不以已安装node_modules证明可复现 |
| UI词典/权限码/权限目录对账 | 通过，新管理端使用既有service读写权限 |

主要命令：

```sh
pnpm install --frozen-lockfile --filter @mosaic-base/shell-example --ignore-scripts
pnpm --filter @mosaic-base/core build
pnpm --filter @mosaic-base/core exec jest --config jest.unit.config.js --runInBand --runTestsByPath src/system/federation/federation.sqlite.spec.ts src/system/auth/__tests__/service-token.service.spec.ts src/system/service-ops/__tests__/service-registry.spec.ts
node examples/mosaic-shell/scripts/mysql-acceptance.cjs
pnpm --filter @mosaic-base/admin typecheck
pnpm --filter @mosaic-base/admin test
MOSAIC_ADMIN_OUTPUT_DIR=.next/federation-p2 pnpm --filter @mosaic-base/admin build
pnpm --filter @mosaic-base/shell-example build
node examples/mosaic-shell/scripts/acceptance.mjs
```

工具链沿用P1的Node22.22.1、pnpm9.15.4、Next16.3.8、React19.2.3和实际锁定的MF。MySQL官方8.4镜像在本机Docker运行，容器/卷由脚本创建并删除。没有改动已有数据库、体验账号或上传文件。

## A05–A06及P1回归

1. production原始HTML经Node MF读取真实Core词条，公开HTML不含Node制品/API私网origin。
2. 任意登记key正确加载生产者；真实storage MF范围/合法零值与错误factory检查保持。
3. CSR实际加载browser remoteEntry/chunk，公开最小应用无Auth/storage请求。
4. 认证管理接口更新词条，SSR/CSR清缓存读到新值。
5. 较慢旧语言响应不覆盖当前语言。
6. API503反馈明确，SSR正文保留，恢复后显式读取可用。
7. MF manifest503错误可见，不抹SSR，恢复后Retry真正加载。
8. 匿名管理/用户身份Node调用拒绝，owner不符或缺grant拒绝；公开/Node字段隔离。
9. 后台真实登记extra模块；网络失败保留输入；保存应用browser/node选择并新增业务能力。保存中禁用字段且Escape不关闭，同一次只产生一笔写请求。
10. 保存不修改当前实例；Restart application切到自定义MF；Node宿主重启后SSR才切换。新extra能力真实执行，Shell制品摘要未变。
11. 引用删除409、错误target整体拒绝；两个应用真实消费不同实现，映射不串用。
12. 真实只读运营账号可查看MF/应用，没有写按钮；Core及后台BFF直接写入均403。
13. 后台停用与错误导出后消费者明确失败；手动恢复可用。停用应用或owner后公开bootstrap404，已有JS不被宣称已撤回。
14. Core真实关闭/重启后配置保留，公开投影和当前SSR仍可读取。
15. 后台390px无整页横向溢出，中文MF区域和写入口可操作；新增标签页支持换行。
16. 最小消费者窄屏、水合和浏览器未处理异常检查通过。

产物位于忽略目录examples/mosaic-shell/artifacts：verification.json、admin-federation.png、admin-federation-mobile.png及消费者截图。截图证明适用UI，实际API/MF调用和数据库检查才是生效证据。

## 已修正问题与限制

- SQLite使用单连接，配置事务串行进入，避免并发browser/node bootstrap嵌套BEGIN；MySQL使用SERIALIZABLE事务，引用校验与配置写入在同一事务中。并发冲突可以失败重试，不做隐藏自动回滚/版本治理。
- SSR刷新与纯CSR启动语义明确：SSR首次水合保持Node宿主同批映射；独立browser重启读当前选择。分端同时更新仍需重启Node，不承诺热替换。
- 锁文件曾因手工块整理留下重复条目；已交pnpm重新生成并通过独立frozen安装。P1记录中此前“frozen安装通过”的结论由本次实际验证纠正，之前执行链没有正确暴露失败。
- 测试使用真实Core的Setup/管理员认证、权限与词条写入，验证码为已有隔离测试机制；不证明production认证或真实云供应商。Core临时SQLite/媒体/日志、应用/后台/Node MF进程与MySQL容器/卷均由脚本清理。
- 没有版本比较、依赖求解、发布快照、实例对账或自动回退。未做全站迁移、真实C端Auth MF、Zone写入、完整Core/MySQL或生产Compose/Zeabur验收。

后续从[任务3.1](tasks.md#3-p3真实认证与用户生命周期)继续，只有全部阶段实际完成后才同步正式规范并归档主变更。
