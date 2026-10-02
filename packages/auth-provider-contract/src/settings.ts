/** Settings are server-side management capabilities, independent of Runtime. */
export interface ProviderSettingsOperation { key: string; label: string; requiredScopes: string[]; }
export interface ProviderSettingsDescriptor { panelKey: string; operations: ProviderSettingsOperation[]; }
export interface ProviderSettingsSnapshot {
    revision: string;
    observedAt: string;
    values: Record<string, unknown>;
    methodRevisions: Record<string, string>;
}
export interface ProviderSettingsChange { operationKey: string; input: Record<string, unknown>; expectedRevision: string; }
export interface ProviderSettingsPreview {
    changes: Array<{ field: string; before: unknown; after: unknown }>;
    affectedMethods: string[];
}
export type ProviderManagementReason = "reauthorization_required" | "scope_insufficient" | "provider_management_unavailable";
export class ProviderManagementError extends Error {
    constructor(public readonly reasonCode: ProviderManagementReason, public readonly requiredScope?: string) { super(reasonCode); this.name = "ProviderManagementError"; }
}
export function assertSettingsDescriptor(value: ProviderSettingsDescriptor): void {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(value.panelKey) || !Array.isArray(value.operations)) throw new Error("Invalid Provider settings panel");
    const keys = new Set<string>();
    for (const op of value.operations) {
        if (!/^[a-z][a-z0-9.-]{0,99}$/.test(op.key) || !op.label || !Array.isArray(op.requiredScopes) || op.requiredScopes.some(scope => typeof scope !== "string" || !scope) || keys.has(op.key)) throw new Error("Invalid or duplicate Provider settings operation");
        keys.add(op.key);
    }
}
export function assertSafeSettingsOutput(value: unknown, depth = 0): void {
    if (depth > 12) throw new Error("Provider settings output is too deep");
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
        if (/(password|secret|token|authorization|cookie|credential)/i.test(key) && !(/Configured$/.test(key) && typeof item === "boolean")) throw new Error("Provider settings contain sensitive output");
        assertSafeSettingsOutput(item, depth + 1);
    }
}
