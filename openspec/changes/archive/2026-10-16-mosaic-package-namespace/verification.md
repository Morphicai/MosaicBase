# Mosaic Base包命名迁移验收

日期：2026-10-16。前置提交7353515；实际交付提交以本目录Git记录为准。范围是自有包命名、仓库调用链与当前文档，不是运行协议或持久化身份全面改名。

## 交付

- 35个具名清单统一规则，33个改名：根mosaic-base，其余@mosaic-base/*；包含workspace和三项嵌套admin-app。一个仅type=module的旧E2E元数据保持无名。
- Core为@mosaic-base/core，Portal为@mosaic-base/portal，旧后台为@mosaic-base/legacy-admin；源码目录仍使用实际旧路径，mosaic-admin与notes-example原名称保持。
- 内部依赖/导入、选择器、pnpm/npm锁文件、Docker/CI、当前SDK与包文档同步；新增零依赖check:packages及CI和5项回归。
- [当前技术命名清单](../../../../docs/NAMING.md)区分显示品牌、CLI/导出、配置/协议、路径/状态与密码学身份；实际标识及不含秘密值的扫描见[evidence/optimus-inventory.json](evidence/optimus-inventory.json)。

## 实际验证

| 检查 | 结果 |
| --- | --- |
| 锁定安装 | frozen/offline/ignore-scripts安装通过；pnpm锁文件仅scope与hook内容校验变化，嵌套npm外部依赖记录逐项相同；未升级第三方依赖 |
| 编译与解析 | 18个相关共享包构建通过；Core、Portal、Admin构建通过；59条新scope依赖边可解析、实际业务客户端可构造 |
| SDK/相关包回归 | 18个选择包的适用检查完成；其中AuthUI为真实SSR检查，其余Node测试。RemoteCache修复后14项通过，Mock Provider 2项、Notes 20项、服务身份Guard包3项通过 |
| 主应用回归 | Portal 22套/223项，Admin 30项，Core身份/服务能力/缓存/HTTP临时SQLite 4套/31项通过；不将其扩称API全库tsc或全仓测试通过 |
| 文档与生成器 | 12段实际展示的SDK代码在新scope下编译通过，新增compile-only模式不发API请求；生成器回归1项通过 |
| 治理与约定 | 文档/包检查共13项回归、check:docs、check:packages、licenses、ports、sdk-usage与差异检查通过；规范同步后严格复验 |
| 历史与本地资源 | 1107份冻结文件逐一SHA256相同；33个已验证归属的生成旧链接（含旧无scope链接及已删除组件库悬空链接）清理，冻结重装后旧client-sdk scope不可解析，新scope正常 |

结构化结果见[evidence/namespace.json](evidence/namespace.json)。Next使用独立namespace-check输出完成构建，构建自动改写的tsconfig/next-env恢复为构建前内容。Core/Portal/Admin体验端口保持停止；没有重置体验数据库、媒体、Cookie或本地配置。

## 暴露并修正的原有缺口

1. Mock Provider返回已删除的credential-request/challenge.credential，源码在本轮仅换scope后即编译失败。对齐现有公开form契约，并验证begin表单的subject可提交complete；不增加旧描述兼容。
2. RemoteCache未给ServerSDK传serviceKey，并把旧签发参数当作现在的audience使用，导致签发失败被缓存降级路径吞掉。对齐当前构造与平台audience；实际缓存往返及请求中的sub/aud断言通过，不修改签名域与权限规则。
3. 离线lockfile-only重解析无法匹配锁定的nodemailer版本；未据此升级或改变依赖。核对原pnpmfile内容hash与旧checksum的关系，更新本次hook内容校验后冻结安装跳过重解析并成功。没有据本机离线缓存判断远端registry可用性。

## 边界

Optimus的CLI bin、SDK类/工厂名、环境变量、HTTP/窗口协议、Cookie/状态、服务key、issuer/audience/salt仍按当前实际契约运行。它们的迁移方案在当前技术命名清单，不因包名完成而补勾。公共npm发布权限、外部仓库/域名更名、额外延期业务及整版Docker/公网候选不在本次验收；本次没有重新执行浏览器业务全链或全新Compose安装。
