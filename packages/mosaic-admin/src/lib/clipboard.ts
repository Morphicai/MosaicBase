"use client";

/** 剪贴板：优先异步 API（仅安全上下文可用）；非 https 的内网访问时降级为 execCommand。 */
export async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        /* 降级 */
    }
    const previous = document.activeElement as HTMLElement | null;
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    try {
        (previous?.closest('[role="dialog"]') || document.body).appendChild(
            box,
        );
        box.focus({ preventScroll: true });
        box.select();
        return document.execCommand("copy");
    } catch {
        return false;
    } finally {
        box.remove();
        if (previous?.isConnected) previous.focus({ preventScroll: true });
    }
}
