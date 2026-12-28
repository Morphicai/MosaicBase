import { createHash } from "node:crypto";
import type { Buyer, CheckoutKind, ConnectionExecutionOrigin } from "@mosaic-base/commerce-contract";
import type { SiteRequestContext } from "@mosaic-base/server-sdk";
import type { CheckoutSource, CommerceCheckout, CommerceProviderConnection } from "./commerce.entity";

export const CHECKOUT_LIFETIME_MS = 15 * 60_000;

export function orderRequestDigest(rawRequestId: string): string {
    return createHash("sha256").update(rawRequestId).digest("hex");
}

export function checkoutRequestKey(
    appKey: string,
    buyer: Buyer,
    kind: CheckoutKind,
    requestId: string,
    serviceKey?: string,
): string {
    return createHash("sha256")
        .update(JSON.stringify([appKey, buyer.realmKey, buyer.userId, kind, serviceKey, requestId]))
        .digest("hex");
}

export function sourceOriginIdentity(source: Pick<CheckoutSource, "publicOrigin" | "origin" | "site">): {
    origin: string;
    prefix?: string;
    clientId?: string;
} {
    if (source.site) {
        return { origin: source.site.origin, prefix: source.site.prefix, clientId: source.site.clientId };
    }
    return { origin: source.origin ?? source.publicOrigin };
}

export function purchaseFingerprint(
    kind: CheckoutKind,
    identifier: string,
    source: Pick<CheckoutSource, "publicOrigin" | "origin" | "site" | "serviceKey">,
): string {
    if (kind === "draft") {
        return createHash("sha256")
            .update(JSON.stringify(["draft", identifier, source.serviceKey ?? null]))
            .digest("hex");
    }
    return createHash("sha256")
        .update(JSON.stringify([kind, kind === "product" ? identifier.toLowerCase() : identifier, sourceOriginIdentity(source)]))
        .digest("hex");
}

export function effectiveCheckoutPath(session: Pick<CommerceCheckout, "handoff" | "source">): string | null {
    return session.handoff?.checkoutPath ?? session.source.checkoutPath ?? null;
}

export function effectiveCheckoutPublicOrigin(session: Pick<CommerceCheckout, "handoff" | "source">): string {
    return session.handoff?.publicOrigin ?? session.source.publicOrigin;
}

export function effectiveCheckoutApplicationKey(session: Pick<CommerceCheckout, "handoff" | "source">): string | undefined {
    return session.handoff?.applicationKey ?? session.source.applicationKey;
}

export function hasHostedBinding(session: Pick<CommerceCheckout, "handoff" | "source">): boolean {
    return Boolean(session.handoff?.checkoutPath || session.source.checkoutPath);
}

export function siteIdentityMatches(
    expected?: { origin: string; prefix: string; clientId: string },
    actual?: Pick<SiteRequestContext, "origin" | "prefix" | "clientId">,
): boolean {
    return expected?.clientId === actual?.clientId &&
        expected?.origin === actual?.origin &&
        expected?.prefix === actual?.prefix;
}

export function effectiveConnectionOrigins(
    connection: Pick<CommerceProviderConnection, "checkoutOrigin" | "executionOrigins">,
): ConnectionExecutionOrigin[] {
    if (Array.isArray(connection.executionOrigins)) {
        return connection.executionOrigins;
    }
    return connection.checkoutOrigin ? [{ origin: connection.checkoutOrigin }] : [];
}

export function findApprovedExecutionOrigin(
    connection: Pick<CommerceProviderConnection, "checkoutOrigin" | "executionOrigins">,
    origin: string,
): ConnectionExecutionOrigin | undefined {
    return effectiveConnectionOrigins(connection).find(entry => entry.origin === origin);
}

export function paymentExecutionOrigin(
    entry?: { executionOrigin?: string; checkoutUrl?: string; origin?: string } | null,
): string | undefined {
    if (!entry) return undefined;
    if (entry.executionOrigin) return entry.executionOrigin;
    if (entry.checkoutUrl) {
        try {
            return new URL(entry.checkoutUrl).origin;
        } catch {}
    }
    return entry.origin;
}
