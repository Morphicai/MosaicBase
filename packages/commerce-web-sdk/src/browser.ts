import type {
    BrowserPaymentCapability,
    CheckoutPayAction,
    CheckoutSnapshot,
    ManualMockPaymentAction,
    PaddlePaymentAction,
} from "@mosaic-base/commerce-contract";
import type { Bootstrap, LoadModule } from "@mosaic-base/shell";
import { startShell } from "@mosaic-base/shell/bootstrap";
import {
    CheckoutHost,
    CommerceError,
    validateCheckoutPayAction,
    type CheckoutAdapterExecutionResult,
    type CheckoutExecutionAdapter,
    type CheckoutExecutionContext,
} from "./index";

export interface PaddleRuntimeLike {
    Environment: { set(environment: "sandbox"): void };
    Initialize(input: { token: string; eventCallback: (event: { name: string; data?: { transaction_id?: string } }) => void }): void;
    Checkout: {
        open(input: {
            transactionId: string;
            settings: {
                allowLogout: false;
                showAddDiscounts: false;
                allowDiscountRemoval: false;
                showAddTaxId: false;
            };
        }): void;
        close?(): void;
    };
}

export interface HandoffPopupLike {
    closed: boolean;
    focus?(): void;
}

export interface CheckoutBrowserAdapterOptions {
    origin?: string;
    bootstrap?: Bootstrap;
    loader?: { load: LoadModule };
    container?: HTMLElement | (() => HTMLElement | null) | null;
    language?: string;
    returnFocus?: () => HTMLElement | null;
    handoffMode?: "popup" | "same_tab";
    fallbackToSameTab?: boolean;
    popupPollMs?: number;
    maxPopupPollMs?: number;
    openWindow?: (url: string, name: string, features: string) => HandoffPopupLike | null;
    assign?: (url: string) => void;
    loadPaddle?: () => Promise<PaddleRuntimeLike>;
    onPopupBlocked?: (url: string) => void;
    onManualMock?: (input: {
        action: ManualMockPaymentAction;
        snapshot: CheckoutSnapshot;
        complete: () => Promise<CheckoutSnapshot>;
        cancel: () => Promise<CheckoutSnapshot>;
    }) => Promise<void> | void;
}

function wrapPaddleSingleInstance(raw: PaddleRuntimeLike): PaddleRuntimeLike {
    let environment: string | undefined;
    let token: string | undefined;
    let notify: ((event: { name: string; data?: { transaction_id?: string } }) => void) | null = null;
    return {
        Environment: {
            set(value: "sandbox") {
                if (environment === value) return;
                if (token || environment) throw new CommerceError("checkout_unavailable");
                raw.Environment.set(value);
                environment = value;
            },
        },
        Initialize(options) {
            const inferredEnv = options.token.startsWith("test_") ? "sandbox" : options.token.startsWith("live_") ? "live" : undefined;
            if (!inferredEnv) throw new CommerceError("checkout_unavailable");
            if (environment && environment !== inferredEnv) throw new CommerceError("checkout_unavailable");
            if (token && token !== options.token) throw new CommerceError("checkout_unavailable");
            notify = options.eventCallback;
            if (!token) {
                raw.Initialize({
                    token: options.token,
                    eventCallback: event => { notify?.(event); },
                });
                environment = inferredEnv;
                token = options.token;
            }
        },
        Checkout: raw.Checkout,
    };
}

let defaultPaddlePromise: Promise<PaddleRuntimeLike> | undefined;

export function createDefaultPaddleLoader(): () => Promise<PaddleRuntimeLike> {
    return () => {
        defaultPaddlePromise ??= new Promise<PaddleRuntimeLike>((resolve, reject) => {
            const win = globalThis as unknown as { Paddle?: PaddleRuntimeLike };
            if (win.Paddle) {
                resolve(wrapPaddleSingleInstance(win.Paddle));
                return;
            }
            const script = document.createElement("script");
            script.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
            script.onload = () => win.Paddle
                ? resolve(wrapPaddleSingleInstance(win.Paddle))
                : reject(new CommerceError("checkout_unavailable"));
            script.onerror = () => reject(new CommerceError("checkout_unavailable"));
            document.head.append(script);
        }).catch(error => {
            defaultPaddlePromise = undefined;
            throw error;
        });
        return defaultPaddlePromise;
    };
}

/** Safely notify the opener window after a hosted checkout interaction returns. Never carries payment success claims. */
export function notifyCheckoutOpener(checkoutId: string, targetOrigin: string): boolean {
    if (typeof window === "undefined" || !window.opener || !targetOrigin) return false;
    try {
        const parsed = new URL(targetOrigin);
        if (parsed.origin !== targetOrigin) return false;
        window.opener.postMessage({ type: "mosaic:checkout:return", checkoutId }, targetOrigin);
        return true;
    } catch {
        return false;
    }
}

export function createCheckoutBrowserAdapter(options: CheckoutBrowserAdapterOptions = {}): CheckoutExecutionAdapter {
    const origin = options.origin ?? (typeof location !== "undefined" ? location.origin : "");
    const assign = options.assign ?? ((url: string) => { location.assign(url); });
    const openWindow = options.openWindow ?? ((url: string, name: string, features: string) =>
        window.open(url, name, features) as HandoffPopupLike | null);
    const loadPaddle = options.loadPaddle ?? createDefaultPaddleLoader();
    const cleanups = new Set<() => void>();
    let generation = 0;

    const registerCleanup = (fn: () => void) => {
        cleanups.add(fn);
        return () => {
            if (cleanups.delete(fn)) fn();
        };
    };

    const dispose = () => {
        generation += 1;
        for (const fn of [...cleanups]) {
            cleanups.delete(fn);
            try { fn(); } catch {}
        }
    };

    return {
        origin,
        dispose,
        async execute(action: CheckoutPayAction, context: CheckoutExecutionContext): Promise<CheckoutAdapterExecutionResult | void> {
            const { snapshot, signal, onReturn } = context;
            const runGeneration = generation;
            if (signal.aborted) throw new CommerceError("session_changed");
            const target = snapshot ?? (context.checkoutId ? { checkoutId: context.checkoutId } : null);
            validateCheckoutPayAction(action, target, origin);

            if (action.type === "handoff") {
                if (typeof location !== "undefined") {
                    const target = new URL(action.url);
                    if (target.origin === origin && target.pathname.replace(/\/$/, "") === location.pathname.replace(/\/$/, "")) {
                        throw new CommerceError("checkout_unavailable");
                    }
                }
                if (options.handoffMode === "popup") {
                    const popup = openWindow(action.url, `mosaic-checkout-${action.checkoutId}`, "popup,width=540,height=760");
                    if (!popup || popup.closed) {
                        options.onPopupBlocked?.(action.url);
                        if (options.fallbackToSameTab) {
                            assign(action.url);
                            return { awaitingReturn: true };
                        }
                        return { handoffBlocked: { url: action.url } };
                    }
                    watchHandoffPopup(popup, action.checkoutId, action.origin, signal, onReturn, registerCleanup,
                        options.popupPollMs ?? 400, options.maxPopupPollMs ?? 15 * 60_000);
                    return { awaitingReturn: true };
                }
                assign(action.url);
                return { awaitingReturn: true };
            }

            if (action.type === "redirect") {
                if (typeof location !== "undefined") {
                    const target = new URL(action.url);
                    if (target.origin === origin && target.pathname.replace(/\/$/, "") === location.pathname.replace(/\/$/, "")) {
                        throw new CommerceError("checkout_unavailable");
                    }
                }
                assign(action.url);
                return { awaitingReturn: true };
            }

            if (action.type === "mock") {
                if (!snapshot || !options.onManualMock || !context.completeMock || !context.cancelMock) {
                    throw new CommerceError("checkout_unavailable");
                }
                await options.onManualMock({
                    action,
                    snapshot,
                    complete: async () => {
                        if (signal.aborted) throw new CommerceError("session_changed");
                        return context.completeMock!();
                    },
                    cancel: async () => {
                        if (signal.aborted) throw new CommerceError("session_changed");
                        return context.cancelMock!();
                    },
                });
                return;
            }

            if (action.type === "paddle") {
                if (!snapshot) throw new CommerceError("checkout_unavailable");
                return openValidatedPaddle(
                    action, snapshot, origin, loadPaddle, signal, onReturn, registerCleanup,
                    () => runGeneration !== generation,
                );
            }

            if (action.type === "browser-mf") {
                const { bootstrap, loader, language, returnFocus } = options;
                const container = typeof options.container === "function" ? options.container() : options.container;
                if (!bootstrap || !loader || !container) throw new CommerceError("checkout_unavailable");
                if (!/^app\.[a-z0-9-]+(?:\.[a-z0-9-]+)*\.payment$/.test(action.capabilityId)) {
                    throw new CommerceError("checkout_unavailable");
                }
                const definition = bootstrap.modules[action.capabilityId];
                if (!definition?.enabled || definition.target !== "browser" || definition.contractMajor !== action.contractMajor || signal.aborted) {
                    throw new CommerceError("checkout_unavailable");
                }
                const region = document.createElement("div");
                region.lang = language ?? (typeof document !== "undefined" ? document.documentElement.lang : "en");
                const restoreFocusEl = typeof document !== "undefined" && typeof HTMLElement !== "undefined" && document.activeElement instanceof HTMLElement
                    ? document.activeElement : null;
                let shell: Awaited<ReturnType<typeof startShell>>;
                try {
                    shell = await startShell({
                        bootstrap,
                        loader,
                        host: {
                            apiBaseUrl: new URL("/api", origin).href,
                            contractMajors: { [action.capabilityId]: action.contractMajor },
                            capabilityOptions: { [action.capabilityId]: { scope: action.scope } },
                        },
                    });
                } catch (error) {
                    throw error instanceof CommerceError
                        ? error
                        : new CommerceError(signal.aborted ? "session_changed" : "checkout_unavailable");
                }
                if (runGeneration !== generation || signal.aborted) {
                    void shell.dispose();
                    throw new CommerceError("session_changed");
                }
                let active = true;
                let returned = false;
                const release = registerCleanup(() => {
                    if (!active) return;
                    active = false;
                    region.remove();
                    signal.removeEventListener("abort", release);
                    if (!signal.aborted) {
                        const focusTarget = returnFocus?.() ?? restoreFocusEl;
                        if (focusTarget?.isConnected) focusTarget.focus();
                    }
                    void shell.dispose();
                });
                try {
                    if (runGeneration !== generation || signal.aborted) throw new CommerceError("session_changed");
                    signal.addEventListener("abort", release, { once: true });
                    container.append(region);
                    const provider = await shell.getSdk(action.capabilityId as `app.${string}.payment`);
                    if (!active || runGeneration !== generation || signal.aborted) throw new CommerceError("session_changed");
                    await provider.open(action, {
                        container: region,
                        onReturn: () => {
                            if (!active || signal.aborted) return;
                            returned = true;
                            release();
                            onReturn();
                        },
                    });
                    if (!returned && (runGeneration !== generation || signal.aborted)) {
                        release();
                        throw new CommerceError("session_changed");
                    }
                    return active ? { awaitingReturn: true } : undefined;
                } catch (error) {
                    release();
                    throw error instanceof CommerceError
                        ? error
                        : new CommerceError(signal.aborted ? "session_changed" : "checkout_unavailable");
                }
            }
        },
    };
}

async function openValidatedPaddle(
    action: PaddlePaymentAction,
    snapshot: CheckoutSnapshot,
    origin: string,
    loadPaddle: () => Promise<PaddleRuntimeLike>,
    signal: AbortSignal,
    onReturn: () => void,
    registerCleanup: (fn: () => void) => () => void,
    isDisposed: () => boolean,
): Promise<CheckoutAdapterExecutionResult> {
    const paddle = await loadPaddle();
    if (isDisposed() || signal.aborted) throw new CommerceError("session_changed");
    validateCheckoutPayAction(action, snapshot, origin);
    let active = true;
    const release = registerCleanup(() => {
        if (!active) return;
        active = false;
        signal.removeEventListener("abort", release);
        try { paddle.Checkout.close?.(); } catch {}
    });
    signal.addEventListener("abort", release, { once: true });
    try {
        if (action.mode === "sandbox") paddle.Environment.set("sandbox");
        paddle.Initialize({
            token: action.clientToken,
            eventCallback: event => {
                if (!active || signal.aborted) return;
                if (event.name === "checkout.completed" && event.data?.transaction_id === action.transactionId) {
                    release();
                    onReturn();
                } else if (event.name === "checkout.closed" &&
                    (!event.data?.transaction_id || event.data.transaction_id === action.transactionId)) {
                    release();
                    onReturn();
                }
            },
        });
        paddle.Checkout.open({
            transactionId: action.transactionId,
            settings: { allowLogout: false, showAddDiscounts: false, allowDiscountRemoval: false, showAddTaxId: false },
        });
        return { awaitingReturn: true };
    } catch (error) {
        release();
        throw error instanceof CommerceError ? error : new CommerceError("checkout_unavailable");
    }
}

function watchHandoffPopup(
    popup: HandoffPopupLike,
    checkoutId: string,
    expectedOrigin: string,
    signal: AbortSignal,
    onReturn: () => void,
    registerCleanup: (fn: () => void) => () => void,
    pollMs: number,
    maxPollMs: number,
): void {
    if (typeof window === "undefined") return;
    let active = true;
    let returned = false;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setInterval> | null = null;

    const trigger = (stopWatching: boolean) => {
        if (!active || signal.aborted) return;
        if (stopWatching) {
            if (returned) return;
            returned = true;
            release();
        }
        onReturn();
    };

    const onMessage = (event: MessageEvent) => {
        if (!active || signal.aborted) return;
        if (event.origin !== expectedOrigin || event.source !== (popup as unknown)) return;
        const payload = event.data as { type?: unknown; checkoutId?: unknown } | null;
        if (!payload || payload.type !== "mosaic:checkout:return" || payload.checkoutId !== checkoutId) return;
        trigger(true);
    };

    const onFocus = () => {
        if (!active || signal.aborted) return;
        if (popup.closed) trigger(true);
        else trigger(false);
    };

    const release = registerCleanup(() => {
        active = false;
        if (timer) clearInterval(timer);
        timer = null;
        window.removeEventListener("message", onMessage);
        window.removeEventListener("focus", onFocus);
        signal.removeEventListener("abort", release);
    });

    window.addEventListener("message", onMessage);
    window.addEventListener("focus", onFocus);
    signal.addEventListener("abort", release, { once: true });
    timer = setInterval(() => {
        if (!active || signal.aborted) {
            release();
            return;
        }
        if (popup.closed) {
            trigger(true);
            return;
        }
        if (Date.now() - startedAt >= maxPollMs) {
            release();
        }
    }, pollMs);
}

declare module "@mosaic-base/shell" {
    interface SdkRegistry {
        [id: `app.${string}.payment`]: BrowserPaymentCapability;
    }
}

export function browserCheckoutHost(options: {
    bootstrap: Bootstrap;
    loader: { load: LoadModule };
    container: HTMLElement;
    signal: AbortSignal;
    language?: string;
    returnFocus?: () => HTMLElement | null;
}): CheckoutHost {
    return {
        origin: location.origin,
        redirect: url => location.assign(url.href),
        async browser(action, onReturn) {
            const { bootstrap, loader, container, signal, language } = options;
            const definition = bootstrap.modules[action.capabilityId];
            if (!definition?.enabled || definition.target !== "browser" || definition.contractMajor !== action.contractMajor || signal.aborted) {
                throw new CommerceError("checkout_unavailable");
            }
            const region = document.createElement("div");
            region.lang = language ?? document.documentElement.lang;
            const restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            const shell = await startShell({ bootstrap, loader, host: {
                apiBaseUrl: new URL("/api", location.origin).href,
                contractMajors: { [action.capabilityId]: action.contractMajor },
                capabilityOptions: { [action.capabilityId]: { scope: action.scope } },
            } });
            let closed = false;
            const close = () => {
                if (closed) return;
                closed = true;
                region.remove();
                signal.removeEventListener("abort", close);
                if (!signal.aborted) {
                    const focus = options.returnFocus?.() ?? restoreFocus;
                    if (focus?.isConnected) focus.focus();
                }
                void shell.dispose();
            };
            try {
                if (signal.aborted) throw new CommerceError("session_changed");
                signal.addEventListener("abort", close, { once: true });
                container.append(region);
                const provider = await shell.getSdk(action.capabilityId as `app.${string}.payment`);
                if (signal.aborted) throw new CommerceError("session_changed");
                await provider.open(action, { container: region, onReturn: () => {
                    close();
                    if (!signal.aborted) onReturn();
                } });
            } catch {
                close();
                throw new CommerceError(signal.aborted ? "session_changed" : "checkout_unavailable");
            }
        },
    };
}
