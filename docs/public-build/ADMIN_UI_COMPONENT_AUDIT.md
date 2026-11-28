# 后台界面与组件使用

真实工作区使用应用内 `packages/mosaic-admin/src/components/ui` 的 shadcn 组件。本地中英文 JSON 与业务多语言词条分开：界面语言随 Cookie 持久化，用户内容、姓名、自定义服务名和内容语言保留原值。

## 组件对照

| 范围 | 当前实现 | 处理依据 |
| --- | --- | --- |
| 表格 | shadcn Table / TableHead / TableCell | 原 TableHead 丢失默认高度，实测仅 20.5px；恢复 h-10 和纵向留白，保持左右内边距 |
| 语言、账号状态、文章状态/语言筛选 | 官方 Select | 替换原生可见 select，保留受控值、表单提交与键盘/焦点行为 |
| 角色授权、站点语言、来源字段和服务启用 | 官方 Checkbox | 替换裸 checkbox，保留权限门控与可访问名称 |
| 账号/角色删除、文章撤下及页内离开确认 | 官方 AlertDialog | 替换浏览器 confirm；取消不写入，关闭后恢复触发按钮焦点 |
| 搜索与文章摘要 | Input / Textarea | 不再另写输入框的边框、圆角和焦点样式 |
| 站点分区 | Tabs | 替换手写标签按钮，保存栏保持页面内边距与窄屏换行 |
| 媒体预览/选取/封面操作 | Button / Card / Dialog 的业务组合 | 仍需要媒体专有布局与图片渲染；复用标准控件，不新增组件包 |
| 富文本编辑器 | Tiptap | shadcn 不提供编辑内核，保留已有编辑功能，外围按钮/输入/弹窗用标准组件 |
| 文件上传 | 隐藏 Input + Button | file input 是浏览器文件选择能力，保持库组件样式与正常选择行为 |

Select/Checkbox 内部生成的隐藏原生控件属于官方 Radix 实现，用于表单值与事件；检查时区分它们和可见的裸控件。浏览器关闭/刷新时的 beforeunload 由浏览器控制，页内操作使用应用弹窗。

本项目 [Dialog](../../packages/mosaic-admin/src/components/ui/dialog.tsx) 的默认宽度是 `min(92vw,32rem)`；双列比较需要显式设置 `w-[min(92vw,48rem)]` 等实际宽度，仅设置 `max-width` 不会使它变宽。内容网格保持 `min-w-0`，宽表格在自身容器滚动；审核同时检查弹窗内部滚动宽度、文字断行和手机操作按钮，不能只检查整页是否溢出。成功通知保存状态键并按当前字典渲染，避免切换语言后保留旧语言提示。

侧栏、资源卡片、媒体网格及空态布局是业务页面组合，不等于自建基础组件库。旧 `optimus-ui` 样式扫描已移除。`/demo` 中的旧外观稿与外部嵌入应用不作为真实工作区验收范围。

## 中英文与后续维护

界面文案在 `src/lib/messages/zh-CN.json` 与 `en-US.json`，客户端接收和服务端一致的字典。新增工作区静态文案使用相同的语义键和命名占位符。原生语言名（简体中文、English）保留，业务数据及供应商自报字段说明不自动翻译。

```sh
pnpm check:admin-ui
pnpm --filter @mosaic-base/admin typecheck
pnpm --filter @mosaic-base/admin test
MOSAIC_ACCEPTANCE_PHASE=ui MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
pnpm check:docs
```

`check:admin-ui` 检查中英文键/占位符一致性、真实工作区硬编码中文和直接使用的基础控件。compiled 验收使用已构建 Core 的完整元数据，执行前须保证 Core build 与源码一致；默认模式仍可直接加载完整 TypeScript，不使用 transpile-only。浏览器证据写入临时 artifacts 目录。

组件源：[官方 Select registry](https://ui.shadcn.com/r/styles/new-york-v4/select.json)、[Checkbox](https://ui.shadcn.com/r/styles/new-york-v4/checkbox.json)、[AlertDialog](https://ui.shadcn.com/r/styles/new-york-v4/alert-dialog.json)。表格来源与许可见 [组件说明](../../packages/mosaic-admin/src/components/ui/SOURCE.md)。
