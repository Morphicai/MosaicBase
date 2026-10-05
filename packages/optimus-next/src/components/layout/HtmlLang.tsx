"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { localeFromPathname } from "../../lib/locale";

/**
 * 让 `<html lang>` 跟随客户端导航。
 *
 * 根布局的 `lang` 只在**首次文档请求**时由服务端决定；`<Link>` 软导航不重新
 * 渲染根布局，因此从 `/zh-CN/...` 切到 `/en-US/...` 后 `lang` 会停留在旧值。
 * 那不是纯粹的无障碍细节：`lang` 错了会让屏幕阅读器用错误语言朗读、也会影响
 * 断词与字体回退，正是「语言切换后页面正确」这条验收的一部分。
 *
 * 没有语言段（账户页、控制台）时保持服务端给的值不动。
 */
export default function HtmlLang() {
    const pathname = usePathname();
    useEffect(() => {
        const language = localeFromPathname(pathname || "");
        if (language) document.documentElement.lang = language;
    }, [pathname]);
    return null;
}
