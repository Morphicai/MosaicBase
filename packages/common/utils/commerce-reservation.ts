import { createHash } from "node:crypto";

export const COMMERCE_SHOP_RESERVATION_PREFIX = "commerce-shop-";
export const COMMERCE_CHECKOUT_RESERVATION_PREFIX = "commerce-pay-";

export function commerceReservationKey(appKey: string, checkout: boolean): string {
    const prefix = checkout ? COMMERCE_CHECKOUT_RESERVATION_PREFIX : COMMERCE_SHOP_RESERVATION_PREFIX;
    return prefix + appKey.slice(0, 23) + "-" + createHash("sha256").update(appKey).digest("hex").slice(0, 12);
}
