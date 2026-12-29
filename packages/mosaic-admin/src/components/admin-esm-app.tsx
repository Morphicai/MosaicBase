"use client";
import { useTheme } from "next-themes";
import { ESMAppOverlayHost, ESMAppProvider } from "@norejs/esmapp/esmapp-react";
import { NextESMApp } from "@norejs/esmapp/next-react";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { workspaceTransport } from "@/lib/workspace-transport";
import { WorkspacePageSkeleton } from "./workspace-presentation";

export function AdminEsmApp({ entryKey, scope, base, plan, locale, messages }: {
    entryKey: string;
    scope: string;
    base: string;
    plan: NonNullable<ComponentProps<typeof NextESMApp>["plan"]>;
    locale: string;
    messages: { unavailable: string; retry: string; loading: string };
}) {
    const { resolvedTheme } = useTheme();
    return <ESMAppProvider context={{ locale, theme: resolvedTheme === "dark" ? "dark" : "light",
        layout: {
            mode: "workspace", shell: "mosaic-admin", globalNavigation: true, globalHeader: true,
            content: { maxWidth: "100%", paddingInline: "0px", paddingBlock: "0px" },
        },
    }} transport={workspaceTransport(entryKey, scope)}>
        <ESMAppOverlayHost className="pointer-events-none fixed inset-0 z-50" />
        <div lang={locale} className="min-w-0">
            <NextESMApp base={base} plan={plan} renderPending={() => <WorkspacePageSkeleton label={messages.loading} />}
                renderStatus={(status) => status.phase === "failed" ? <div className="space-y-3">
                    <p role="alert">{messages.unavailable}</p>
                    <Button variant="outline" onClick={() => window.location.reload()}>{messages.retry}</Button>
                </div> : null} />
        </div>
    </ESMAppProvider>;
}
