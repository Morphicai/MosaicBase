import { BadRequestException } from "@nestjs/common";
import type { ProductText } from "@mosaic-base/commerce-contract";
import { isDeepStrictEqual } from "node:util";
import type { CommerceAppRecord, CommerceProduct, CommerceQuote } from "./commerce.entity";

export function currencyAllowed(app: Pick<CommerceAppRecord, "currencies"> | undefined, currency: string): boolean {
    return !app?.currencies.length || app.currencies.includes(currency);
}

export function localizedProduct(product: CommerceProduct, requested?: string, fallback?: string): ProductText & { locale?: string } {
    for (const locale of [requested, fallback]) {
        const key = locale && Object.keys(product.translations ?? {}).find(candidate => candidate.toLowerCase() === locale.toLowerCase());
        if (key) return { ...product.translations![key], locale: key };
    }
    return { name: product.name };
}

export function validateTranslations(translations: Record<string, ProductText>, locales?: string[]) {
    if (Object.keys(translations).length > 20) throw new BadRequestException("Too many translations");
    for (const [locale, text] of Object.entries(translations)) {
        if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(locale) || locales?.length && !locales.includes(locale) ||
            !text || typeof text.name !== "string" || !text.name.trim() || text.name.length > 160 ||
            (text.description !== undefined && (typeof text.description !== "string" || text.description.length > 1000)) ||
            Object.keys(text).some(key => !["name", "description"].includes(key))) {
            throw new BadRequestException("Invalid product translation");
        }
    }
}

export function quotedProductTerms(product: CommerceProduct) {
    return { salesEpoch: product.salesEpoch ?? 1, purchaseType: product.purchaseType,
        billingInterval: product.billingInterval ?? null, fulfillmentServiceKey: product.fulfillmentServiceKey ?? null,
        subscriptionGroup: product.subscriptionGroup ?? null, extensions: product.extensions ?? null };
}

export function matchesQuotedProduct(product: CommerceProduct, quote: CommerceQuote) {
    return quote.snapshot.productTerms ? isDeepStrictEqual(quotedProductTerms(product), quote.snapshot.productTerms)
        : product.version === quote.productVersion;
}
