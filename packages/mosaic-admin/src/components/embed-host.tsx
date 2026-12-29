"use client";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import type { EmbedSession } from "@/lib/embed";
import type { Dictionary } from "@/lib/dictionary";
export function EmbedHost({
    serviceKey,
    title,
    locale,
    t,
    commerceSelection,
    childAddress = "",
}: {
    serviceKey: string;
    title: string;
    locale: string;
    t: Dictionary;
    commerceSelection?: { app: string; order?: string };
    childAddress?: string;
}) {
    const frame = useRef<HTMLIFrameElement>(null),
        sessionRef = useRef<EmbedSession | null>(null);
    const { resolvedTheme } = useTheme();
    const [session, setSession] = useState<EmbedSession | null>(null),
        [connected, setConnected] = useState(false),
        [error, setError] = useState<
            | "identityUnavailable"
            | "loadFailed"
            | "unsupportedProtocol"
            | "identityExpired"
            | "handshakeTimeout"
            | null
        >(null),
        [nonce, setNonce] = useState(0),
        [bootstrap, setBootstrap] = useState("");
    async function issue() {
        const r = await fetch(
            `/api/embed/${encodeURIComponent(serviceKey)}/session`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: "{}",
                signal: AbortSignal.timeout(15000),
            },
        );
        const result = await r.json().catch(() => null);
        if (
            !r.ok ||
            !result ||
            typeof result.token !== "string" ||
            !result.token ||
            !Number.isFinite(result.expiresIn) ||
            result.expiresIn <= 0 ||
            result.expiresIn > 120 ||
            result.entry?.key !== serviceKey ||
            !/^[a-z][a-z0-9-]{0,49}$/.test(result.entry?.scope || "") ||
            result.entry?.url !== `/admin/${result.entry?.scope}/` ||
            !["first-party", "second-party", "third-party"].includes(
                result.entry?.trustLevel,
            ) ||
            !Array.isArray(result.perms) ||
            result.perms.some((value: unknown) => typeof value !== "string") ||
            typeof result.user?.account !== "string"
        )
            throw new Error("identityUnavailable");
        return result as EmbedSession;
    }
    useEffect(() => {
        let active = true;
        setSession(null);
        setBootstrap("");
        setConnected(false);
        setError(null);
        issue()
            .then(async (value) => {
                let html = "";
                if (value.entry.trustLevel !== "first-party") {
                    const r = await fetch(value.entry.url + childAddress, {
                        headers: { Authorization: "Bearer " + value.token },
                        signal: AbortSignal.timeout(15000),
                    });
                    if (
                        !r.ok ||
                        !r.headers.get("content-type")?.includes("text/html")
                    )
                        throw new Error("loadFailed");
                    html = await r.text();
                    const base = `<base href="${window.location.origin}${value.entry.url}">`;
                    html = /<head[^>]*>/i.test(html)
                        ? html.replace(/<head[^>]*>/i, (match) => match + base)
                        : base + html;
                }
                if (active) {
                    sessionRef.current = value;
                    setBootstrap(html);
                    setSession(value);
                }
            })
            .catch((e) => {
                if (active)
                    setError(
                        e instanceof Error && e.message === "loadFailed"
                            ? "loadFailed"
                            : "identityUnavailable",
                    );
            });
        return () => {
            active = false;
            sessionRef.current = null;
        };
    }, [serviceKey, nonce, childAddress]);
    const opaque = session?.entry.trustLevel !== "first-party";
    useEffect(() => {
        if (!session) return;
        let active = true;
        const send = (message: unknown) =>
            frame.current?.contentWindow?.postMessage(
                message,
                opaque ? "*" : window.location.origin,
            );
        const onMessage = async (event: MessageEvent) => {
            if (
                event.source !== frame.current?.contentWindow ||
                event.origin !== (opaque ? "null" : window.location.origin)
            )
                return;
            const message = event.data;
            if (!message || typeof message.type !== "string") return;
            if (message.type === "mosaic:ready") {
                if (message.version !== 1) {
                    send({
                        type: "mosaic:error",
                        payload: { code: "UNSUPPORTED_VERSION" },
                    });
                    setError("unsupportedProtocol");
                    return;
                }
                const value = sessionRef.current;
                if (!value) return;
                send({
                    type: "mosaic:handshake",
                    version: 1,
                    payload: {
                        token: value.token,
                        user: value.user,
                        perms: value.perms,
                        locale,
                        ...(commerceSelection ? { commerceSelection } : {}),
                        theme: resolvedTheme || "light",
                    },
                });
                setError(null);
                setConnected(true);
            } else if (
                message.type === "mosaic:commerce-services" &&
                serviceKey === "order-service" && sessionRef.current
            ) {
                window.location.assign("/services");
            } else if (message.type === "mosaic:commerce-selection" && serviceKey === "order-service" && sessionRef.current) {
                const { app, order } = message.payload ?? {};
                if (typeof app !== "string" || !/^[a-z][a-z0-9-]{0,49}$/.test(app) ||
                    (order != null && (typeof order !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(order)))) return;
                const url = new URL(window.location.href);
                url.searchParams.set("app", app);
                if (order) url.searchParams.set("order", order);
                else url.searchParams.delete("order");
                if (url.href !== window.location.href) window.history.replaceState(null, "", url);
            } else if (message.type === "mosaic:refresh-token") {
                try {
                    const value = await issue();
                    if (active) {
                        sessionRef.current = value;
                        setError(null);
                        setSession(value);
                        send({
                            type: "mosaic:token",
                            payload: { token: value.token, perms: value.perms },
                        });
                    }
                } catch {
                    if (active) {
                        sessionRef.current = null;
                        send({
                            type: "mosaic:error",
                            payload: { code: "IDENTITY_UNAVAILABLE" },
                        });
                        setError("identityExpired");
                    }
                }
            }
        };
        window.addEventListener("message", onMessage);
        send({ type: "mosaic:host-ready", version: 1 });
        return () => {
            active = false;
            window.removeEventListener("message", onMessage);
        };
    }, [session, opaque, locale, resolvedTheme, commerceSelection, serviceKey]);
    useEffect(() => {
        if (session && connected)
            frame.current?.contentWindow?.postMessage(
                {
                    type: "mosaic:context",
                    payload: { locale, theme: resolvedTheme || "light" },
                },
                opaque ? "*" : window.location.origin,
            );
    }, [session, connected, locale, resolvedTheme, opaque]);
    useEffect(() => {
        if (!session || !connected) return;
        let active = true;
        const timer = setTimeout(async () => {
            try {
                const value = await issue();
                if (!active) return;
                sessionRef.current = value;
                setError(null);
                setSession(value);
                frame.current?.contentWindow?.postMessage(
                    { type: "mosaic:token", payload: { token: value.token, perms: value.perms } },
                    opaque ? "*" : window.location.origin,
                );
            } catch {
                if (!active) return;
                sessionRef.current = null;
                setError("identityExpired");
                frame.current?.contentWindow?.postMessage(
                    {
                        type: "mosaic:error",
                        payload: { code: "IDENTITY_UNAVAILABLE" },
                    },
                    opaque ? "*" : window.location.origin,
                );
            }
        }, Math.max(1000, (session.expiresIn - 15) * 1000));
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [session, connected, opaque]);
    useEffect(() => {
        if (!session || connected) return;
        const timer = setTimeout(() => setError("handshakeTimeout"), 10000);
        return () => clearTimeout(timer);
    }, [session, connected]);
    return (
        <div className="absolute inset-0">
            {!connected && !error && (
                <div role="status" className="absolute inset-0 grid place-items-center bg-background">
                    {t.embedUi.connecting}
                </div>
            )}
            {error && (
                <div
                    role="alert"
                    className="absolute inset-x-4 top-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-4"
                >
                    <p className="text-sm text-destructive">
                        {t.embedUi[error]}
                    </p>
                    <Button
                        variant="outline"
                        onClick={() => setNonce((value) => value + 1)}
                    >
                        {t.embedUi.retry}
                    </Button>
                </div>
            )}
            {session && (
                <iframe
                    key={nonce}
                    ref={frame}
                    title={title}
                    src={opaque ? undefined : session.entry.url + childAddress}
                    srcDoc={opaque ? bootstrap : undefined}
                    sandbox={
                        opaque
                            ? "allow-scripts allow-forms allow-downloads"
                            : "allow-scripts allow-forms allow-downloads allow-same-origin"
                    }
                    referrerPolicy="same-origin"
                    className={connected ? "block size-full border-0 bg-background" : "invisible block size-full border-0"}
                />
            )}
        </div>
    );
}
