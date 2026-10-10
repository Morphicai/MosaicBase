"use client";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { EmbedSession } from "@/lib/embed";
import type { Dictionary } from "@/lib/dictionary";
export function EmbedHost({
    serviceKey,
    title,
    locale,
    t,
}: {
    serviceKey: string;
    title: string;
    locale: string;
    t: Dictionary;
}) {
    const frame = useRef<HTMLIFrameElement>(null),
        sessionRef = useRef<EmbedSession | null>(null);
    const { resolvedTheme } = useTheme();
    const [session, setSession] = useState<EmbedSession | null>(null),
        [connected, setConnected] = useState(false),
        [error, setError] = useState(""),
        [nonce, setNonce] = useState(0),
        [bootstrap, setBootstrap] = useState("");
    async function issue() {
        const r = await fetch(
            `/api/embed/${encodeURIComponent(serviceKey)}/session`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: "{}",
            },
        );
        const result = await r.json();
        if (!r.ok)
            throw new Error(
                result.message ||
                    t.embedUi.identityUnavailable,
            );
        return result as EmbedSession;
    }
    useEffect(() => {
        let active = true;
        setSession(null);
        setBootstrap("");
        setConnected(false);
        setError("");
        issue()
            .then(async (value) => {
                let html = "";
                if (value.entry.trustLevel !== "first-party") {
                    const r = await fetch(value.entry.url, {
                        headers: { Authorization: "Bearer " + value.token },
                    });
                    if (
                        !r.ok ||
                        !r.headers.get("content-type")?.includes("text/html")
                    )
                        throw new Error(
                            t.embedUi.loadFailed,
                        );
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
                if (active) setError(e.message);
            });
        return () => {
            active = false;
            sessionRef.current = null;
        };
    }, [serviceKey, nonce]);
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
            if (message.type === "optimus:ready") {
                if (message.version !== 1) {
                    send({
                        type: "optimus:error",
                        payload: { code: "UNSUPPORTED_VERSION" },
                    });
                    setError(
                        t.embedUi.unsupportedProtocol,
                    );
                    return;
                }
                const value = sessionRef.current;
                if (!value) return;
                send({
                    type: "optimus:handshake",
                    version: 1,
                    payload: {
                        token: value.token,
                        user: value.user,
                        perms: value.perms,
                        locale,
                        theme: resolvedTheme || "light",
                    },
                });
                setConnected(true);
            } else if (message.type === "optimus:refresh-token") {
                try {
                    const value = await issue();
                    if (active) {
                        sessionRef.current = value;
                        setSession(value);
                        send({
                            type: "optimus:token",
                            payload: { token: value.token },
                        });
                    }
                } catch (e) {
                    if (active) {
                        send({
                            type: "optimus:error",
                            payload: { code: "IDENTITY_UNAVAILABLE" },
                        });
                        setError(
                            e instanceof Error
                                ? e.message
                                : t.embedUi.identityExpired,
                        );
                    }
                }
            }
        };
        window.addEventListener("message", onMessage);
        send({ type: "optimus:host-ready", version: 1 });
        return () => {
            active = false;
            window.removeEventListener("message", onMessage);
        };
    }, [session, opaque, locale, resolvedTheme]);
    useEffect(() => {
        if (session && connected)
            frame.current?.contentWindow?.postMessage(
                {
                    type: "optimus:context",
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
                setSession(value);
                frame.current?.contentWindow?.postMessage(
                    { type: "optimus:token", payload: { token: value.token } },
                    opaque ? "*" : window.location.origin,
                );
            } catch {
                if (!active) return;
                setError(t.embedUi.identityExpired);
                frame.current?.contentWindow?.postMessage(
                    { type: "optimus:error", payload: { code: "IDENTITY_UNAVAILABLE" } },
                    opaque ? "*" : window.location.origin,
                );
            }
        }, Math.max(1000, (session.expiresIn - 15) * 1000));
        return () => { active = false; clearTimeout(timer); };
    }, [session, connected, opaque]);
    useEffect(() => {
        if (!session || connected) return;
        const timer = setTimeout(
            () =>
                setError(
                    t.embedUi.handshakeTimeout,
                ),
            10000,
        );
        return () => clearTimeout(timer);
    }, [session, connected]);
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-2xl font-semibold tracking-tight">
                    {title}
                </h1>
                <Badge variant="outline">
                    {connected
                        ? t.embedUi.connected
                        : t.embedUi.connecting}
                </Badge>
            </div>
            {error && (
                <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
                >
                    <p className="text-sm text-destructive">{error}</p>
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
                    src={opaque ? undefined : session.entry.url}
                    srcDoc={opaque ? bootstrap : undefined}
                    sandbox={
                        opaque
                            ? "allow-scripts allow-forms allow-downloads"
                            : "allow-scripts allow-forms allow-downloads allow-same-origin"
                    }
                    referrerPolicy="same-origin"
                    className="h-[calc(100svh-13rem)] min-h-96 w-full rounded-lg border bg-background"
                />
            )}
        </div>
    );
}
