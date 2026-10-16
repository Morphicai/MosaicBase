# 人工词条、API 与 SDK

后台 `/i18n` 按 `namespace + key` 维护文案。运营账号需要 `platform:i18n:read` 查看/导出、`platform:i18n:write` 增改删/导入。后台界面自己的中英JSON独立维护，人工词条供应用消费。AI翻译等待后续Agent能力。

## 语言与回退

- 词条语言代码支持 `zh-CN`、`en-US`、`ja-JP` 等 `xx` 或 `xx-YY` 格式。编辑器包含站点启用语言和命名空间已保存语言，可手动添加语言。
- 公开接口按目标语言读取；目标为空或纯空白时使用该键的 `zh-CN` 源文，源文也空则省略该键。此规则与站点默认语言独立。
- API和SDK省略locale时使用`zh-CN`；应用应明确传入当前页面/用户选择的语言。
- 应用在缺键或接口失败时使用自己的内置提示。`I18nSDK.load()`返回map，`t()`对不存在键返回key；SDK不会替应用决定加载/错误界面。
- 支持语言代码不等于Portal全部页面或后台界面已经翻译成对应语言。首版界面验证基线仍为中文、英文。

## 管理流程

创建命名空间的第一条词条，填写至少一种语言，可增改译文和备注、搜索/翻页、查看缺译文提示。提交时输入锁定，失败后保留草稿并允许重试；删除需确认。

导出与导入使用同一格式：

```json
{
  "namespace": "portal",
  "entries": {
    "blog.searchPlaceholder": {
      "translations": { "zh-CN": "搜索文章…", "en-US": "Search articles…" },
      "remark": "Blog search input"
    }
  }
}
```

文件上限1 MB。整批先验证再事务写入；merge只补缺，不覆盖人工值；replace替换文件中同名键的全部译文和备注，未列出的键保留。命名空间清空后，原导出文件可恢复。命名空间内key不重复添加`portal.`前缀。

## 公开消费

`GET /api/i18n/portal?locale=en-US` 匿名读取并按IP限频；返回 `{code:200,data:{namespace,locale,messages}}`。未知命名空间404；非法语言/命名空间400；限频429。应用可用自己的同源API代理，管理接口不能作为匿名读接口使用。

```ts
import { BaseHttpService, I18nSDK } from '@mosaic-base/client-sdk';

// Browser: use the application's same-origin proxy.
const reader = new I18nSDK(new BaseHttpService({ baseURL: '/api' }));
const messages = await reader.load('portal', 'en-US');
const hint = messages['blog.searchPlaceholder'] ?? 'Search articles…';
reader.clearCache();
```

SDK默认按命名空间/语言缓存60秒，并合并相同在途请求；可用 `cacheTtlMs` 调整。`clearCache()`清理缓存及后续读取的在途复用，旧调用仍可能获得自己的旧快照，但不能污染新的缓存。响应格式异常和网络错误会抛出，失败不会缓存成空成功。

SSR配置绝对API基址，并按应用更新要求选择缓存。本项目Portal使用 `cacheTtlMs: 0` 和请求内memo，后续页面请求读取当前文案；浏览器演示使用默认TTL，提供“清除缓存并重新加载”。服务器与浏览器缓存彼此独立；管理端保存不会自动清理所有外部应用的缓存。

```ts
const serverReader = new I18nSDK(
  new BaseHttpService({ baseURL: 'https://your-site.example/api', withCredentials: false }),
  { cacheTtlMs: 0 },
);
```

运行Portal后访问 `/docs/sdk/i18n?locale=en-US`（中文使用`zh-CN`）。SSR区域文字在原始HTML中；CSR区域由浏览器自行请求，可切语言、清缓存和重试。博客搜索提示也真实使用同一命名空间。源码见[文档案例](../packages/optimus-next/src/app/docs/sdk/i18n/page.tsx)、[CSR案例](../packages/optimus-next/src/app/docs/sdk/i18n/i18n-client-demo.tsx)和[SSR读取器](../packages/optimus-next/src/lib/cms-text.ts)，完整SDK用法见[包文档](../packages/client-sdk/README.md)。
