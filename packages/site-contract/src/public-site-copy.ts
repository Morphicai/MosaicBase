import type { MetadataTextValue } from "./content-references";

export const PUBLIC_SITE_NAMESPACE = "portal";

// Each pair is [English, Simplified Chinese].
export const publicSiteCopy = {
    "nav.blog": ["Blog", "博客"],
    "nav.news": ["News", "新闻"],
    "nav.announcements": ["Announcements", "公告"],
    "nav.articles": ["Articles", "文章"],
    "nav.site": ["Site navigation", "站点导航"],
    "nav.breadcrumb": ["Breadcrumb", "面包屑导航"],
    "nav.openMenu": ["Open menu", "打开菜单"],
    "nav.skipMain": ["Skip to content", "跳至主要内容"],
    "nav.links": ["Site links", "站点入口"],
    "nav.publications": ["Publications", "内容栏目"],
    "site.explore": ["Explore the site", "探索站点"],
    "site.appearance": ["Appearance", "外观"],
    "site.themeSystem": ["System", "跟随系统"],
    "site.themeLight": ["Light", "浅色"],
    "site.themeDark": ["Dark", "深色"],
    "site.language": ["Language", "语言"],
    "site.switchError": ["Could not switch language.", "暂时无法切换语言。"],
    "site.retry": ["Retry", "重试"],
    "site.signIn": ["Sign In", "登录"],
    "site.signInTitle": ["Sign in", "登录"],
    "site.signOut": ["Sign out", "退出登录"],
    "site.profile": ["Profile", "个人中心"],
    "auth.siteReauthenticate": ["Sign in again to continue to the site that requested access.", "请重新验证身份，完成后会返回发起登录的站点。"],
    "site.signInDescription": ["Sign in to continue on this page.", "登录后返回当前页面。"],
    "site.closeSignIn": ["Close sign-in dialog", "关闭登录窗口"],
    "site.fullSignIn": ["Open the full sign-in page", "打开独立登录页"],
    "site.signOutError": ["Could not sign out. Please try again.", "暂时无法退出，请重试。"],
    "home.welcome": ["Welcome to the site.", "欢迎访问本站。"],
    "home.introUnavailable": ["Some homepage content is temporarily unavailable.", "部分首页内容暂时无法加载。"],
    "home.promotionUnavailable": ["The promotion is temporarily unavailable.", "推广说明暂时无法加载。"],
    "home.latest": ["Latest updates", "最新动态"],
    "home.latestUnavailable": ["Latest updates are temporarily unavailable.", "暂时无法加载最新动态。"],
    "home.viewSection": ["View all", "查看全部"],
    "content.home": ["Home", "首页"],
    "blog.searchPlaceholder": ["Search articles…", "搜索文章…"],
    "content.searchLabel": ["Search articles", "搜索文章"],
    "blog.searchButton": ["Search", "搜索"],
    "blog.clearSearch": ["Clear search", "清除搜索"],
    "content.pagination": ["Pagination", "分页"],
    "content.previous": ["Previous", "上一页"],
    "content.next": ["Next", "下一页"],
    "content.empty": ["No published articles yet", "暂无已发布文章"],
    "content.noResults": ["No matching articles", "未找到匹配的文章"],
    "content.emptyCategories": ["No public categories yet.", "暂无公开分类。"],
    "content.notFound": ["Content not found", "内容不存在或已撤下"],
    "content.unavailable": ["Content temporarily unavailable", "暂时无法读取内容"],
    "content.original": ["Translation unavailable. The original is shown below.", "所选语言暂无译文，以下为原文。"],
    "content.onThisPage": ["On this page", "本文目录"],
    "content.share": ["Share article", "分享文章"],
    "content.linkCopied": ["Link copied.", "链接已复制。"],
    "content.copyLink": ["Article link", "文章链接"],
    "content.preview": ["Authorized preview", "授权预览"],
    "content.previewRemoved": ["This article is unavailable for preview.", "这篇文章已无法预览。"],
    "section.blog.description": ["Ideas, stories, and practical guides.", "分享观点、实践与指南。"],
    "section.news.description": ["Recent stories and updates.", "查看近期动态和进展。"],
    "section.announcements.description": ["Important notices and service updates.", "查看重要通知和服务更新。"],
    "section.article.description": ["Browse published content by category.", "按分类浏览已发布的内容。"],
    "auth.name": ["Authentication", "身份验证"],
    "auth.choose": ["Choose how you’d like to sign in.", "选择登录方式。"],
    "auth.wait": ["Please wait…", "请稍候…"],
    "auth.continue": ["Continue", "继续"],
    "auth.email": ["Email", "邮箱"],
    "auth.phone": ["Phone", "手机号"],
    "auth.username": ["Username", "用户名"],
    "auth.password": ["Password", "密码"],
    "auth.identifierType": ["Identifier type", "账号类型"],
    "auth.signInPassword": ["Sign in with password", "使用密码登录"],
    "auth.register": ["Create account", "创建账号"],
    "auth.createAccount": ["Create an account", "创建账号"],
    "auth.existingAccount": ["Already have an account? Sign in", "已有账号？登录"],
    "auth.useAnotherEmail": ["Use a different email", "使用其他邮箱"],
    "auth.enterprise": ["Enterprise sign-in · {name}", "企业登录 · {name}"],
    "auth.continueWith": ["Continue with {name}", "使用 {name} 继续"],
    "auth.startMethod": ["Start {name}", "启动 {name}"],
    "auth.lookup": ["Email sign-in lookup", "按邮箱查找登录方式"],
    "auth.methods": ["Sign-in methods", "登录方式"],
    "auth.otherMethods": ["Other sign-in methods", "其他登录方式"],
    "auth.orContinue": ["or continue with", "或使用其他方式登录"],
    "auth.methodsLoading": ["Loading sign-in methods…", "正在加载登录方式…"],
    "auth.methodsUnavailable": ["Sign-in methods are temporarily unavailable.", "登录方式暂不可用。"],
    "auth.noMethods": ["No sign-in methods are enabled for this project.", "此站点暂未启用登录方式。"],
    "auth.methodRemoved": ["The selected sign-in method is no longer available. Choose another method to continue.", "此登录方式已停用，请选择其他方式。"],
    "auth.account": ["your account", "当前账号"],
    "auth.signedIn": ["Signed in as {name}.", "已登录为 {name}。"],
    "auth.linkHelp": ["Sign in to your existing account again to link this method.", "请重新登录原有账号，再关联此登录方式。"],
    "auth.linkSignOut": ["Sign out and sign in to your existing account before linking.", "请退出并登录原有账号，再关联登录方式。"],
    "auth.completeLink": ["Complete account linking", "完成账号关联"],
    "auth.error": ["Could not sign in. Check your details or try again.", "登录未完成，请检查填写内容或重试。"],
    "auth.permission": ["Your account doesn’t have access.", "此账号没有所需的访问权限。"],
    "auth.sessionUnavailable": ["Session status is temporarily unavailable.", "登录状态暂不可用。"],
    "auth.passwordLength": ["Use {min}–{max} characters.", "请输入 {min}–{max} 个字符。"],
    "auth.scan": ["Scan to sign in", "扫码登录"],
    "auth.deviceApproval": ["Confirm this request on your device.", "请在你的设备上确认。"],
    "auth.showCode": ["Start this method to display a code.", "启动登录方式后显示二维码。"],
    "auth.restart": ["Start again", "重新开始"],
    "auth.challenge.pending": ["Waiting for confirmation", "等待确认"],
    "auth.challenge.scanned": ["Code scanned", "已扫码"],
    "auth.challenge.confirming": ["Confirm on your device", "请在设备上确认"],
    "auth.challenge.confirmed": ["Confirmation received", "已收到确认"],
    "auth.challenge.expired": ["Request expired. Start again.", "请求已过期，请重新开始。"],
    "auth.challenge.rejected": ["Request rejected. Start again.", "请求已拒绝，请重新开始。"],
    "auth.customLoading": ["Loading sign-in component…", "正在加载登录组件…"],
    "auth.customFailed": ["This sign-in component could not be loaded. Try again or choose another method.", "无法加载登录组件，请重试或选择其他方式。"],
    "auth.customMissing": ["This sign-in component is not installed in this application. Choose another method.", "此应用缺少对应的登录组件，请选择其他方式。"],
    "auth.back": ["Back to site", "返回站点"],
    "auth.callback.checking": ["Verifying your sign-in…", "正在验证登录…"],
    "auth.callback.success": ["Signed in successfully", "登录成功"],
    "auth.callback.cancelled": ["Sign-in was cancelled", "登录已取消"],
    "auth.callback.denied": ["Access denied", "访问被拒绝"],
    "auth.callback.expired": ["Your session couldn’t be verified.", "无法验证登录会话。"],
    "auth.callback.unavailable": ["Couldn’t complete sign-in", "暂无法完成登录"],
    "auth.callback.continue": ["Continue to the site", "继续访问站点"],
    "profile.title": ["Profile", "个人资料"],
    "profile.description": ["View your current account and identity.", "查看当前账号与身份信息。"],
    "profile.nickname": ["Nickname", "昵称"],
    "profile.id": ["User ID", "用户 ID"],
    "profile.created": ["Registered", "注册时间"],
    "profile.reload": ["Reload profile", "重新读取资料"],
    "site.pageUnavailable": ["The page is temporarily unavailable.", "页面暂不可用。"],
    "site.pageUnavailableDetail": ["Try again shortly.", "请稍后重试。"],
    "site.pageNotFound": ["Page Not Found", "页面未找到"],
    "site.pageNotFoundDetail": ["The address may have changed or the page may have been removed.", "地址可能已变更，或页面已撤下。"],
} as const;

export type PublicSiteCopyKey = keyof typeof publicSiteCopy;
export type PublicSiteCopy = Record<PublicSiteCopyKey, string> & { fallbackLocales?: Partial<Record<PublicSiteCopyKey, string>> };

export function resolvePublicSiteCopy(locale: string, dictionary?: {
    messages: Record<string, string>;
    resolvedLocales?: Record<string, string>;
}): PublicSiteCopy {
    const builtInLocale = locale === 'zh-CN' ? 'zh-CN' : 'en-US';
    const fallbackLocales: NonNullable<PublicSiteCopy['fallbackLocales']> = {};
    const pairs = Object.entries(publicSiteCopy).map(([key, values]) => {
        const text = dictionary?.messages[key]?.trim();
        const resolved = text ? dictionary?.resolvedLocales?.[key] : builtInLocale;
        if (resolved && resolved !== locale) fallbackLocales[key as PublicSiteCopyKey] = resolved;
        return [key, text || values[builtInLocale === 'zh-CN' ? 1 : 0]];
    });
    return { ...Object.fromEntries(pairs), fallbackLocales } as PublicSiteCopy;
}

export function defaultPasswordLoginLabel(): { displayName: string; displayNameReference: MetadataTextValue } {
    const key = "auth.signInPassword";
    const [displayName] = publicSiteCopy[key];
    return {
        displayName,
        displayNameReference: { kind: "text", parts: [{ kind: "message", namespace: PUBLIC_SITE_NAMESPACE, key,
            fallback: { text: displayName, locale: "en-US" } }] },
    };
}

export type CategoryTranslations = Record<string, { name?: string; description?: string }>;

export function localizedCategory<T extends { name: string; description?: string | null; translations?: CategoryTranslations }>(
    category: T, locale: string, defaultLocale: string,
): T {
    const candidates = [locale, defaultLocale, "en-US"].map(tag => category.translations?.[tag]);
    return {
        ...category,
        name: candidates.find(copy => copy?.name)?.name ?? category.name,
        description: candidates.find(copy => copy?.description)?.description ?? category.description,
    };
}
