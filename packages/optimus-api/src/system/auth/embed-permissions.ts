import { matches } from "@mosaic-base/permission";
export function canOpenEmbed(
    entry: { enabled?: boolean; entryType?: string; scope?: string; permCode?: string; permCodes?: string[] },
    user: { type?: number; perms?: string[] },
): boolean {
    if (entry.enabled === false || entry.entryType !== "embed" || !entry.scope) return false;
    const permissions = user.perms || [];
    if (user.type === 0 || permissions.includes("*")) return true;
    const required = entry.permCodes?.length
        ? entry.permCodes
        : entry.permCode
        ? [entry.permCode]
        : ["platform:service:read"];
    return required.some((code) => permissions.some((permission) => matches(permission, code)));
}
