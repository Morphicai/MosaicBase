"use client";

import { RefreshCw } from "lucide-react";
import { useInterfaceText } from "@/components/providers";
import { contentFailureNotice, isStaleFailure, type ContentFailure } from "@/components/content-request";
import { Button } from "@/components/ui/button";
import type { InterfaceKey } from "@/lib/interface-text";

/** 一次操作成功后的状态提示：文案键加可选占位符，按当前字典渲染。 */
export type ContentNotice = { key: InterfaceKey; values?: Record<string, unknown> } | null;

export function contentNotice(key: InterfaceKey, values?: Record<string, unknown>): ContentNotice {
    return { key, values };
}

/**
 * 成功提示与失败提示。失败只按失败码归类，Core 的原因作为补充；不弹浏览器对话框。
 * 页面手里的版本落后时给出「重新加载」：`reload` 由调用方决定是整页刷新还是重取列表。
 */
export function ContentFeedback({ notice, failure, reload }: { notice: ContentNotice; failure: ContentFailure | null; reload?: () => void }) {
    const text = useInterfaceText();
    if (failure) {
        const { key, values } = contentFailureNotice(failure);
        return (
            <div className="flex flex-wrap items-center gap-3">
                <p role="alert" className="text-sm text-destructive">{text(key, values)}</p>
                {reload && isStaleFailure(failure.code) && (
                    <Button type="button" size="sm" variant="outline" onClick={reload}>
                        <RefreshCw />
                        {text("admin.content.editor.reload")}
                    </Button>
                )}
            </div>
        );
    }
    if (notice) return <p role="status" className="text-sm text-muted-foreground">{text(notice.key, notice.values)}</p>;
    return null;
}
