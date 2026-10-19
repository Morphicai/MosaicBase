export type MfTarget = "browser" | "node";
export type MfModule = { key: string; name: string; target: MfTarget; entry: string; expose: string; enabled: boolean; rowRevision: number };
export type Selection = { shell: string; bindings: Record<string, string> };
export type MfApplication = {
    appId: string;
    name: string;
    enabled: boolean;
    ownerServiceKey: string | null;
    entryServiceKeys: string[];
    browser: Selection;
    node: Selection | null;
    rowRevision: number;
};
