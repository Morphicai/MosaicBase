# @mosaic-base/platform-permissions

平台自身（`platform` 命名空间）的权限目录：有哪些资源、每个资源有哪些动作、
各自是干什么的。

```ts
import { PLATFORM } from "@mosaic-base/platform-permissions";

PLATFORM.order.read            // → "platform:order:read"，拼错编译期就报
PLATFORM.$all                  // → 全部码，扁平清单
PLATFORM.$catalog.order.purpose // → "订单"
```

## 为什么单独成包（这是个例外，别照抄）

规则是**声明与实现同库同版本**——子服务的权限目录必须留在它自己的包里。

平台是唯一的例外：它的实现横跨两个包，守卫在 `optimus-api`、菜单 `requires` 在
`optimus-ui`，两边要引用同一份码，而 UI 不该反向依赖 API 源码。目录只能放在
它们共同的下游，于是有了这个包。

**`partner-service` 这类子服务不适用。** 它们的实现就在同一个库里，
目录跟着走即可。放到共享包只会让子服务的声明离它的实现更远，
而"离得近"正是这条规则想要的。

## 动作的 `source` 是什么

| 值 | 含义 |
|---|---|
| `explicit` | 代码里显式写了 `@Perm("platform:xxx:yyy")` |
| `derived` | 由类级 `@PermResource` + HTTP 方法推导：`GET → read`，其余 `→ write` |

`derived` 的意思是**没人确认过这个动作的语义**。推导规则会出错——
一个 `GET /export/all` 触发全量导出却被判成 `read`；一个 `POST /search`
其实是查询却被判成 `write`。

它**不参与判定**（判定只看码），只是「动作粒度该收敛哪些」的待办清单。
当前 19 个资源里有 28 个动作是 `derived`。

## 改这个文件

目录是**权威**，不是代码的镜像：

```bash
pnpm perm:sync --check   # 对账：代码里要求的动作必须都在目录里，不一致非零退出
pnpm perm:sync --write   # 把差异写进目录，diff 进 git 供人过目
```

**没有「自动同步」那一档。** 新增一个动作必须是有人看过的决定——
这是「加一个 action 就给所有持通配的角色发一次权限」那个问题的另一半。

工具会出错：`perm-snapshot` 的扫描器曾因正则未锚定行首，把文档注释里
提到的 `@AllowNoPerm` 当成真声明，让 `POST /backups/trigger` 整条从基线里消失，
`platform:backup` 差点被写成只有 `read`。所以工具只对账、只生成 diff，
不自动改这份目录。
