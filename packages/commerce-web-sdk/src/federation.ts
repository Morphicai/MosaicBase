import type { FactoryContext } from "@mosaic-base/shell";
import { CommerceBuyerSdk } from "./index";

export function createSdk({ http, options, signal, target }: FactoryContext): CommerceBuyerSdk {
    const appKey = (options as { appKey?: unknown } | undefined)?.appKey;
    if (target !== "browser" || !http || typeof appKey !== "string") {
        throw new Error("commerce.buyer requires Browser HTTP and an appKey");
    }
    return new CommerceBuyerSdk(http, appKey, signal);
}
