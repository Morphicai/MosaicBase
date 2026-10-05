"use client";

import Link from "next/link";
import { Button } from "@optimus/design-system";
import { useAdminLanguage } from "../lib/i18n/client";

/**
 * 404 兜底界面。
 *
 * 做成客户端组件只为一件事：读本地字典。它没有任何 CMS 依赖——这正是 4.6
 * 要的兜底形态，平台不可达时它照样能显示。
 */
export default function NotFound() {
    const { t } = useAdminLanguage();
    return (
        <div className="px-5 py-20 text-center">
            <h1 className="text-3xl font-bold">{t("notfound.title.text")}</h1>
            <p className="mt-3 text-muted-foreground">{t("notfound.hint.text")}</p>
            <Button asChild className="mt-6">
                <Link href="/">{t("notfound.action.home")}</Link>
            </Button>
        </div>
    );
}
