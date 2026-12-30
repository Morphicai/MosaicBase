import { matches } from "@mosaic-base/permission";

export const commerceSections = [
    { key: "order", label: "订单管理", permission: "order:read" },
    { key: "product", label: "商品管理", permission: "product:read" },
    { key: "connection", label: "支付连接", permission: "provider:read" },
    { key: "settings", label: "应用设置", permission: "application:write" },
] as const;

export type CommerceSectionKey = typeof commerceSections[number]["key"];

export function allowedCommerceSections(user: { type?: number; perms?: string[] }) {
    const perms = user.perms ?? [];
    if (user.type === 0) return [...commerceSections];
    return commerceSections.filter(({ permission }) =>
        perms.some(held => matches(held, `order-service:${permission}`)),
    );
}

export function hasCommerceSectionPermission(
    user: { type?: number; perms?: string[] },
    sectionKey: string,
) {
    return allowedCommerceSections(user).some(section => section.key === sectionKey);
}
