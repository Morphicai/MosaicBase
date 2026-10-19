# 人工词条、API 与 SDK

后台 `/i18n` 按 `namespace + key` 维护应用文案。运营账号需要 `platform:i18n:read` 查看/导出、`platform:i18n:write` 增改删/预览确认导入。后台界面自己的中英JSON独立维护。AI翻译等待后续Agent能力。

## 语言与回退

- 语言代码支持 `zh-CN`、`en-US`、`ja-JP` 等 `xx` 或 `xx-YY`。编辑器包含站点启用语言和命名空间已保存语言，可手动添加。
- 目标译文为空或纯空白时使用该键的`zh-CN`源文，源文也空则省略该键；此规则独立于站点默认语言。省略locale使用`zh-CN`，应用应明确传入当前语言。
- key按精确名称区分：`Title`和`title`是不同键，`constructor`等合法名称也可导出/回导。命名空间使用小写slug；key无需重复添加`portal.`前缀。
- `I18nSDK.load()`返回map，`t()`对不存在的键返回键名字符串。应用负责显示内置文案及加载/故障反馈。
- 可保存某语言代码不等于所有Portal页面和后台界面均已翻译。当前界面语言基线为中文、英文。

## 编辑与冲突

创建第一条词条后，命名空间才出现在列表。编辑起点携带`id/rowRevision`；更新、删除必须提交当时的`expectedRevision`。同一词条旧页面返回409并保留输入，可比较服务器最新值，明确采用后才切换基线。其他键的独立编辑不会使本键产生假冲突。提交时输入锁定，失败后允许重试。

管理路径相对Core的`/api/system/i18n`；Admin同源BFF使用`/api/i18n`：

| 操作 | 路径与控制字段 |
| --- | --- |
| 列表与编辑读取 | `GET /entries?namespace=portal`、`GET /entries/:id`返回词条修订；列表另含namespaceRevision |
| 创建 | `POST /entries`仅接受namespace/key/translations/remark，标识及修订归服务端所有 |
| 修改/删除 | `PUT /entries/:id`、`DELETE /entries/:id`携带expectedRevision；不在提交时自动读取最新修订代填 |
| 缺译文与单语补缺 | `GET /missing`返回entryId/rowRevision；`PUT /translation`同时携带entryId、namespace、key、locale、text、expectedRevision，已有译文拒绝覆盖 |
| 导出 | `GET /export?namespace=portal`返回可移植文件，无数据库ID/修订 |

单语工具绑定实际entryId；同名键删除重建后，旧标识和修订不能写入新行。最后一个词条删除后修订元信息仍保留，公开空命名空间返回404。

## 先预览，再导入

导出和输入文件使用同一格式：

```json
{"namespace":"portal","entries":{"blog.searchPlaceholder":{"translations":{"zh-CN":"搜索文章…","en-US":"Search articles…"},"remark":"Blog search input"}}}
```

后台选择merge/replace并预览逐键逐语言的新增、替换、清除及备注变化，明确确认后才写入。输入上限1MiB/5000键；预览差异文本上限2MiB，超限需拆批。

- merge只补空白/缺少的译文与备注，保留现有值。
- replace替换文件所列同名键的全部译文和备注；文件没保留的语言会清除，未列键保持。
- 预览后namespace有任何实际增改删，或输入/模式改变，必须重新预览。批次校验或SQL写入失败不会留下部分修改。清空命名空间后，可用原文件重新预览并恢复。

API调用同样分两步：

```ts
// managementCall由宿主提供已认证的管理请求；不用于匿名业务SDK。
const input = { ...exportedFile, mode: 'replace' };
const preview = await managementCall('import/preview', 'POST', input);
const result = await managementCall('import', 'POST', {
  ...input,
  expectedNamespaceRevision: preview.expectedNamespaceRevision,
  previewDigest: preview.previewDigest,
  previewToken: preview.previewToken,
});
```

确认凭据由服务端签发，有效15分钟，绑定用途、当前操作者、模式、输入、基线和实际差异。单独计算digest或传入浏览器计数不能绕过预览。确认时仍检查当前权限；凭据不写入日志。提交响应丢失后，重复提交可能提示基线已改变，保留文件重新预览可核对已提交结果。

## 公开消费与刷新

`GET /api/i18n/portal?locale=en-US`匿名按IP限频，返回`{code:200,data:{namespace,locale,messages}}`。未知命名空间404，非法语言/命名空间400，限频429；公开形状不带管理修订。

应用从所选MF取得能力：

```ts
const reader = await shell.getSdk('i18n.messages');
const messages = await reader.load('portal', locale);
const hint = messages['blog.searchPlaceholder'] ?? 'Search articles…';
const latest = await reader.refresh('portal', locale);
// 有意清理全部已加载范围时使用reader.clearCache()。
```

默认缓存按namespace/locale隔离，TTL60秒，合并相同在途读取；可配置`cacheTtlMs`。`refresh(namespace, locale)`只刷新指定范围，跳过旧缓存及旧在途复用；其他范围保持。旧调用仍可能取得自己的快照，但不能覆盖刷新后的缓存。异常和网络失败抛出，不缓存为空成功。

服务器按请求/操作创建Shell，并配置绝对API地址及`'i18n.messages': {cacheTtlMs: 0}`；结束时dispose。参考站点使用TTL0与请求内memo，新的SSR请求读取当前文案。浏览器示例使用默认TTL，提供“刷新当前语言”；后台保存不会向所有已打开应用推送更新。装配入口见[SDK指南](SDK.md)。

访问`/docs/sdk/i18n?locale=en-US`（中文使用zh-CN）：SSR文字在原始HTML中；CSR独立匿名读取、切语言、刷新及重试。博客搜索提示也消费同一namespace。见[文档案例](../packages/mosaic-site/src/app/docs/sdk/i18n/page.tsx)、[CSR案例](../packages/mosaic-site/src/app/docs/sdk/i18n/i18n-client-demo.tsx)、[SSR读取器](../packages/mosaic-site/src/lib/cms-text.ts)和[包文档](../packages/client-sdk/README.md)。
