"use client";
import { useContext, useLayoutEffect, type ReactNode } from "react";
import { useTheme } from "next-themes";
import { WorkspacePageSkeleton } from "./workspace-presentation";
import { Button } from "@/components/ui/button";
import { ESMAppOverlayHost, ESMAppProvider } from "@norejs/esmapp/esmapp-react";
import { NextESMAppRoute, NextESMAppWorkspace, type NextESMAppApprovedPlan } from "@norejs/esmapp/next-react";
import { commerceBase, CommerceRouteContext, type CommerceRouteApp } from "./commerce-navigation";

export function OrderWorkspaceRoute({ approved, app }: {
    approved: NextESMAppApprovedPlan;
    app: CommerceRouteApp;
}) {
    const setApp = useContext(CommerceRouteContext);
    useLayoutEffect(() => {
        setApp?.(app);
        return () => setApp?.(current => current === app ? null : current);
    }, [app, setApp]);
    return <NextESMAppRoute {...approved} />;
}

const transport = (target: string, options?: RequestInit) => {
    const url = new URL(target);
    if (!url.pathname.startsWith("/admin/commerce/api/")) throw new Error("Unknown workspace API");
    return fetch("/api/workspaces/order-service/v1/" + url.pathname.slice("/admin/commerce/api/".length) + url.search, options);
};

export function OrderWorkspace({ initial, locale, children }: {
    initial?: NextESMAppApprovedPlan;
    locale: string;
    children: ReactNode;
}) {
    const { resolvedTheme } = useTheme();
    const chinese = locale.startsWith("zh");
    const context = {
        locale,
        theme: resolvedTheme === "dark" ? "dark" : "light",
        layout: {
            mode: "workspace",
            shell: "mosaic-admin",
            globalNavigation: true,
            globalHeader: true,
            content: { maxWidth: "100%", paddingInline: "0px", paddingBlock: "0px" },
        },
    };
    const loading = <WorkspacePageSkeleton label={chinese ? "正在读取 Commerce" : "Loading Commerce"} />;
    return <ESMAppProvider context={context} transport={transport}>
        <ESMAppOverlayHost className="pointer-events-none fixed inset-0 z-50" />
        <div lang={locale} className="min-w-0 [&:has([data-commerce-failed])_p[role=alert]]:hidden">
            <NextESMAppWorkspace initial={initial} base={commerceBase}
                renderPending={() => loading}
                renderStatus={(status) => status.phase === "failed" ? (
                    <div data-commerce-failed className="space-y-3">
                        <div role="alert">{chinese ? "Commerce 加载失败" : "Commerce could not load"}</div>
                        <Button variant="outline" onClick={() => location.reload()}>{chinese ? "重试" : "Try again"}</Button>
                    </div>
                ) : null}>{children}</NextESMAppWorkspace>
        </div>
    </ESMAppProvider>;
}
