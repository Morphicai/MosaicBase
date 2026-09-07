## Why

**今天，任何持有 `platform:role:write` 的普通管理员，发一次请求就能变成平台超管。**

```
POST /role  { "name": "x", "menuCodes": ["*"] }
```

四件事凑起来：

1. `menuCodes` **没有任何校验** —— `role.service.ts` 的 `create` / `update` 直接把数组
   删了重插进 `op_sys_role_menu`，不过 `validateGrant`，也不过 `belongsTo`
2. `"*"` 是**合法授予值**（`validateGrant("*") === true`），且
   `matches("*", 任意码) === true`
3. `role.service.ts:47-51` —— **非超管创建角色时，系统自动把他加进这个角色**
4. `optimus-api` **一个 `@RequireSuperAdmin` 端点都没有**（只有 partner-service 有 4 个），
   所以 `*` 与 `type=0` 在平台侧的可达端点集合**完全相同**

第 3 条的注释写了它的动机：「超管可以查看所有角色，普通用户不绑就看不见自己建的角色」。
也就是说——**自绑是为绕开可见性限制打的补丁，而这个补丁本身就是提权路径。**
根因在 `findList`（`role.service.ts:143`）拿**成员关系**当可见性判据。

## 不采用的方案：「只能授予自己已有的权限」

这是防提权最容易想到的规则，但它会逼出一个反效果：

> 权限管理员必须先拥有全站所有权限，才能给别人配权限。

那他就是个超管等价体了——为了防提权引入的规则，自己造出了最高权限账号。

真实的组织里，**「配权限的能力」与「被配的权限」是两个正交维度**：
IT/安全岗要能给运营配 `platform:order:write`，同时自己看不到任何订单。
这是职责分离，不是权限不足。

所以本变更不约束「你能给什么」，而是约束**权力能不能绕回到自己身上**。

## What Changes

四层，逐层都不看「你持有什么码」：

- **可见性与成员关系解耦** —— `findList` 改为「持 `platform:role:read` 即可看到全部角色」
  （能看 ≠ 能改）；随即**删除创建角色时的自动自绑**。
  这是其余三层的前提：不改它，自绑会一直是后门
- **拆码** —— 「配权限」从「改角色」里分出来。新增 `PUT /role/:id/perms`
  归 `platform:permission:write`；`UpdateRoleDto` / `CreateRoleDto` 去掉 `menuCodes`。
  休眠资源 `platform:permission` 在这里复活
- **自我排除**（非超管）—— 不能改自己所属任一角色的权限；不能把自己加入任何角色
- **提权类码不可传递**（非超管）—— 不得授予全局/命名空间通配、
  `platform:permission:write`、`platform:role:write`，给谁都不行。
  没有这层，我可以给同事配上 `permission:write` 再请他来改我的角色

外加两件配套：

- **授予前校验** —— `menuCodes` 每一项过 `validateGrant` + `belongsTo`，
  越界或不合法整份拒绝。这是目前完全缺失的一步
- **权限变更进操作日志** —— 记录谁改了哪个角色、改前改后的码集合

不改的：判定语义、`matches` 行为、超管 `type=0 → ['*']`、服务目录 `grants`
（那是服务身份，不是角色授权）、`op_sys_role_menu` 表结构。

## Capabilities

### New Capabilities
- `permission-delegation`: 谁可以把权限授予谁。可见性与成员关系的分界、
  配权限与改角色的能力分离、自我排除、提权类码不可传递、授予前校验与审计

### Modified Capabilities
- `permission-codes`: 新增一条 Requirement——授予侧的码在**落库前**必须过
  `validateGrant` 与 `belongsTo`。原规则只说了「授予侧 MAY 使用后缀通配」，
  没说这件事由谁在哪一步保证，实际结果是没人保证

## Impact

- `packages/optimus-api/src/system/role/` —— controller 拆端点、service 加判定、
  删自绑、改 `findList`
- `packages/optimus-api/src/system/user/` —— 「把自己加入角色」的路径不止在 role 模块，
  `POST /user/role/update` 同样要拦
- `packages/optimus-ui` —— 授权入口从角色编辑弹窗拆出；角色列表不再依赖成员关系
- `packages/permission` —— 可能新增一个「这个码是否属于提权类」的判定导出，
  避免在 api 与 ui 各写一遍清单
- 种子数据 —— **不需要改**，见下

**可达性基线天然不变。** 种子里 role 1（管理员）已持有 `platform:permission:*` 与
`platform:role:*`，role 2（运营）两者都没有。所以拆码之后：管理员照旧能配权限，
运营照旧不能碰角色。那个一直是死码的 `platform:permission:*` 正好在这里被用上。

> 数字来自 `packages/optimus-api/db/optimus-minimal.sql`，不是线上库。
> 实施前要用同口径查一次实例，两边不一致以实例为准。

**存量组合要单独盘。** 第四层只管**新的**授予，不回收已有的码。
若实例里存在 `type=1` 且同时持有 `platform:role:*` 与 `platform:permission:*` 的账号，
它今天就是超管等价——需要一个盘点脚本列出来，由超管决定怎么处理。

**排序**：本变更与 `permission-model-gaps` 缺口 ①（通配码落库）**互相独立但相邻**。
缺口 ① 把 `资源:*` 展开成具体码之后，第四层里「禁止授予通配」这条的适用面会大幅缩小
（因为界面本来就不再产生通配码），但规则仍需保留——API 直接收到通配码的路径不会消失。
