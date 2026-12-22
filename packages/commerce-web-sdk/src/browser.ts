import type { BrowserPaymentCapability } from "@mosaic-base/commerce-contract";
import type { Bootstrap, LoadModule } from "@mosaic-base/shell";
import { startShell } from "@mosaic-base/shell/bootstrap";
import { CheckoutHost, CommerceError } from "./index";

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
