# Tasks：Site Config 瘦身（7 字段版）

> 用户决定：站点配置只管通用，个性化（首页、页脚导航、hero 卡）不进站点配置。
> 当前 SiteConfig 是「通用 + 首页内容 + 页脚内容」混装，既难管也不一致。这次只收"通用"。

## 目标形状
保持 7 项：`publicUrl` / `logoUrl` / `copy[].name` / `defaultLanguage` / `enabledLanguages` / `copy[].seo.title` / `copy[].seo.description` / `copy[].seo.imageUrl`。
移除：`copy[].home` / `copy[].footer` / `copy[].navigation`。

## 1. site-contract（包层）
- [ ] `SiteConfig` / `LocalizedCopy` 删 home / footer / navigation
- [ ] `defaultSiteConfig` 不再造 home / footer 初始文案
- [ ] `parseSiteConfig` 继续收紧：旧存的 home/footer 字段在写入时被拒绝（URL 校验、pure accept-list）

## 2. Portal（消费方）
- [ ] `app/[locale]/page.tsx` 首页改为不依赖 `home`：主标题用 `name / description`；主按钮固定 `/blog`；highlights 由 FeatureGrid 内置静态（与之前默认配置对应）
- [ ] `components/layout/Footer.tsx`：不读 footer.text / links，静态渲染品牌 + 年份
- [ ] `lib/seo.ts` / `lib/sitemap.ts` / `lib/robots.ts` 只依赖 7 个通用字段

## 3. 后端
- [ ] `SiteService.update()` 与新契约一致
- [ ] migration：`SiteConfigSlim1800000000000`，把已存 config JSON 中的 home / footer / navigation 移除（同一事务，幂等），含 `down()` 恢复这三个字段的旧值

## 4. 后台 UI
- [ ] mosaic-admin `/site` 表单删掉两块（首页 / 页脚）section，仅保留品牌 / SEO / 语言

## 5. 环境变量清理（来自独立的 env audit）
- [ ] `optimus-next/.env.example`：删 `NEXT_PUBLIC_OPTIMUS_AUTH0_CONNECTION_KEY` / `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` / `NEXT_PUBLIC_OPTIMUS_SUPABASE_CONNECTION_KEY`（4 条没有代码读）
- [ ] `packages/optimus-api/.env.example`：删 `SUPABASE_OAUTH_REDIRECT_URI` / `AUTH_ADMIN_ORIGIN` / `GAMEWEMADE_SDK_*`（2 条）/ `CLIENT_USER_SIGN_KEY`（legacy，只存在于删除过的 guards README）
- [ ] root `.env.example`/`docker-compose.cms.yml`：把审计确认的"代码默认值真实写入、但例子里是占位符"的秘钥注释标清，不再用「真实生产值」的表示样式（flag 四条 `.env.cms.test` 里的 REDIS_PASSWORD / JWT_SECRET / CRYPTO_SECRET / MOSAIC_PREVIEW_SECRET 的标注）

## 6. 验证
- [ ] `optimus-api` + `optimus-next` + `site-contract` + `mosaic-admin` tsc 无新错
- [ ] 测试包运行至少超过基线（api 41, portal 205, client-sdk 17, site 34）
- [ ] clean SQLite 走 migration:run：home/footer/navigation 被剔除；`down()` 后恢复
- [ ] Portal zh-CN / en-US 首页 / 页脚视觉不退化（以截图为证）
EOF
echo ok