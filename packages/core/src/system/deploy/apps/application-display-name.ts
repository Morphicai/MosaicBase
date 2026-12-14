import type { AppManifest } from "../manifest/manifest";
import type { DeployableAppEntity } from "../entities/deployable-app.entity";

export const DISPLAY_NAME_MAX = 128;
export type DisplayNameSource = "override" | "manifest" | "name";

/** 声明 displayName 与后台覆盖值共用的规则:非空、单行、最多 128 个码点。不合格时返回 null。 */
export function normalizeDisplayName(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const label = value.trim();
    if (!label || [...label].length > DISPLAY_NAME_MAX || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) return null;
    return label;
}

/** 生效显示名称:后台覆盖 → 声明 displayName → 稳定标识。 */
export function effectiveDisplayName(row: Pick<DeployableAppEntity, "name" | "displayNameOverride">, manifest: Pick<AppManifest, "displayName">) {
    if (row.displayNameOverride) return { displayName: row.displayNameOverride, displayNameSource: "override" as const };
    return manifest.displayName
        ? { displayName: manifest.displayName, displayNameSource: "manifest" as const }
        : { displayName: row.name, displayNameSource: "name" as const };
}
