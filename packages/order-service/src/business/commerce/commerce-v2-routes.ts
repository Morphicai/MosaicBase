const APP_KEY = "[a-z][a-z0-9-]{0,49}";
const CHECKOUT_ID = "[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}";

const V2_CREATE = new RegExp(`^/public/v2/apps/${APP_KEY}/checkouts$`);
const V2_READ = new RegExp(`^/public/v2/apps/${APP_KEY}/checkouts/${CHECKOUT_ID}$`);
const V2_ACTION = new RegExp(
    `^/public/v2/apps/${APP_KEY}/checkouts/${CHECKOUT_ID}/(quote|confirm|handoff|pay|refresh|complete|cancel)$`,
);

/** Exact publicApi whitelist for v2 Checkout endpoints. Never opens arbitrary /public/v2/ paths. */
export function isAllowedCommerceV2PublicRoute(method: string, path: string): boolean {
    if (method === "POST" && (V2_CREATE.test(path) || V2_ACTION.test(path))) return true;
    if (method === "GET" && V2_READ.test(path)) return true;
    return false;
}
