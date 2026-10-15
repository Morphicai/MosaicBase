# 通用站点配置

后台 `/site` 维护一份站点配置，品牌、SEO和语言共用同一套契约。运营账号需要 `platform:document:read` 查看、`platform:document:write` 保存。媒体选择另需文件读权限，上传另需文件写权限；公开读取无需登录。

| 区域 | 字段 | 用途 |
| --- | --- | --- |
| 品牌 | 公开地址 | 完整HTTP(S) origin，用于canonical、分享链接及站点索引；不带路径、查询或凭据 |
| 品牌 | Logo | 各语言共用；可选已登记公开图片或合法公开图片URL |
| 品牌 | 各语言名称和描述 | 站点展示名称、首页描述及SEO默认文案 |
| SEO | 各语言标题和描述 | 搜索与分享信息；留空时采用该语言站点名称/描述 |
| SEO | 共享图片 | 各语言共用的分享图片 |
| 语言 | 默认和启用语言 | 未指定语言时的公开配置、内容入口重定向，以及语言URL是否可访问 |

表单可维护启用语言的全部文案，首版提供中英开关，并显示已配置的其他语言。至少保留一种语言，默认语言必须启用且有名称。停用语言会移除它的站点文案配置，文章和词条仍保留；再次启用后可重新填写。

非默认语言的名称、描述和SEO全部留空时，不创建空文案；公开面采用默认语言并返回 `copyMissing: true` 和实际 `language`。填写该语言任意文案后，需填写名称。回退是整份语言文案的回退，不逐字段拼接不同语言。未启用语言请求返回400，Portal对应页面返回404。

保存失败保留输入并允许重试；成功后使用服务端规范化值。后台界面语言与站点内容语言独立，改站点默认语言不会改变运营界面语言。

## API 与 SDK

- Core管理端：`GET/PUT /api/site`，读写含 `copy` 的存储形状。
- Core公开端：`GET /api/public/site?language=en-US`，返回单语言展示配置；省略语言使用站点默认值。
- 后台同源BFF：`GET/PUT /api/site`，使用HttpOnly管理员会话。
- 使用者：[client-sdk](../packages/client-sdk/README.md) 的 `client.site.getConfig(language?)`，返回契约校验过的配置，接口失败抛错。

```ts
const site = await client.site.getConfig('en-US');
const title = site.seo.title || site.name;
// site.language 是实际文案语言；site.copyMissing 表明是否回退。
```

SSR需要给SDK配置完整API基址；浏览器可使用应用同源 `/api` 代理。SDK仅合并进行中的相同请求，不缓存已完成的站点结果。Portal页面读取当前配置；无语言前缀的内容入口以307/no-store跳到当前默认语言，并只在配置服务故障时使用上次成功语言作为降级。

演示站导航、首页功能条目及页脚由应用维护。个性化内容可通过独立内容契约和SDK扩展；通用站点配置不承担页面编排。图片访问与引用删除见[媒体指南](MEDIA.md)。实际域名/HTTPS和容器部署按[自部署指南](SELF_HOSTING.md)验证。
