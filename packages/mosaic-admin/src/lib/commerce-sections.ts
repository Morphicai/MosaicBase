export const commerceSections = [
    { key: "order", label: "订单管理", permission: "order:read" },
    { key: "product", label: "商品管理", permission: "product:read" },
    { key: "connection", label: "支付连接", permission: "provider:read" },
    { key: "settings", label: "应用设置", permission: "application:write" },
] as const;
