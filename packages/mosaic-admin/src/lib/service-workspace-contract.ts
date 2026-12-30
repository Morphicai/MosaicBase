export type DeclarationState = "active" | "pending" | "waiting" | "unverified" | "stopped" | "failed";
type Entry = { id: string; type: string; pathPattern?: string; entryName?: string; scope?: string; basePath?: string; embedPath?: string; esmApp?: true };
type AppDescription = {
    manifestVersion: number; appKey: string; name: string; description?: string; entries: Entry[];
    install?: { required: boolean; version?: number };
    sdkRequirements?: { id: string; target: Target; major: number }[];
    permissions?: Record<string, string[] | { actions: Record<string, { source: "explicit" | "derived" }> }>;
};
type Capability = { id: string; major: number; description: string };
type Preview = { packages: { producer: string; version: string; capabilities: (Capability & { targets: string[] })[] }[]; unavailable: number };

export type PageEntryApproval = {
    id: string; name: string; portalVisibility: "primary" | "mapped-only"; pathMode: "declared" | "internal";
};

export type ApplicationDeclaration = {
    key: string; serviceId: number; serviceRevision: number; sourceRevision: number; deploymentAttempt: string | null;
    activeDeploymentAttempt?: string | null;
    state: DeclarationState; error: string | null; origin: string; checkedAt: string | null; publicEnabled: boolean; publicPath: string;
    canApproveEsmApp?: boolean; activeEsmAppEntries?: string[]; hasEsmAppApproval?: boolean;
    activePageEntries?: Array<{
        entryId: string; key: string; id: number; pageEntryName: string | null;
        pathPattern: string | null; enabled: boolean; portalAsset: boolean; portalVisibility: PageEntryApproval["portalVisibility"];
    }>;
    activeFingerprint: string | null; activeGrants: string[]; activeDeclaration: AppDescription | null;
    candidate: { integrationFingerprint: string; mfPreview?: Preview;
        declaration: AppDescription & { requests?: { code: string; reason: string }[]; mfReleases?: string[] };
    } | null;
};

export type Target = "browser" | "node";
export type Release = { version: string; published?: boolean; status: "active" | "verified"; conflicts: string[]; declaration: {
    capabilities: (Capability & { usage: string; exposes: Partial<Record<Target, string>> })[];
    targets: Partial<Record<Target, { digest: string }>>;
} };
export type Producer = { key: string; owner: string; official: boolean; liveVersion: string | null; releases: Release[];
    application?: { key: string; name: string; description: string | null } | null };
export type MfRegistry = { revision: number; extensions: boolean; nodeExtensions: boolean; producers: Producer[];
    namespaces: { serviceId: number; publisherKey: string; checkedAt: string | null; error: string | null }[];
    identities?: { serviceId: number; nodeCapabilities: string[] }[];
};

export type ServiceMount = {
    zoneKey: string; kind: "page" | "asset"; origin: string; path: string; pattern: string; preferred: boolean; defaultApp: boolean;
    version: number; state: "disabled" | "unavailable" | "shadowed" | "active" | "pattern";
};

export type ApplicationOperations = {
    serviceId: number; rowRevision: number; mounts: ServiceMount[];
    services: {
        key: string; entryType: string; pathPattern: string | null; primaryRoute: boolean; pageEnabled?: boolean;
        portalVisibility?: "primary" | "mapped-only"; pageEntryName?: string; portalAsset?: boolean;
        adminMode: "iframe" | "esmapp" | null; savedEsmApp: boolean; permCodes: string[];
        scope: string | null; gateway: { plane: string; routed: boolean; targetServiceKey?: string }[];
    }[];
};

export type ServiceImpact = {
    checkedAt: string; ownedEntries: string[]; mounts: ServiceMount[];
    referencedBy: {
        applications: { appId: string; name: string; relation: string }[];
        gatewayReferences: { key: string; name: string; planes: string[] }[];
        directoryReferences: { key: string; parentKey: string }[];
    };
};

export function declarationLabel(row: ApplicationDeclaration, zh: boolean) {
    const states = zh
        ? { active: "已接入", pending: row.activeFingerprint ? "变更待确认" : "待接入", waiting: "待发现",
            stopped: "已停用", failed: "声明读取失败", unverified: "来源待验证" }
        : { active: "Connected", pending: row.activeFingerprint ? "Pending changes" : "Awaiting integration", waiting: "Awaiting discovery",
            stopped: "Disabled", failed: "Declaration unavailable", unverified: "Source unverified" };
    return states[row.state];
}

export function declarationError(code: string, zh: boolean): string {
    switch (code) {
        case "APPLICATION_MANUAL_ENTRY_EXISTS": return zh ? "该应用已有手动登记。请先核对列表里的现有记录。" : "This application is already registered manually. Check its existing record.";
        case "APPLICATION_KEY_IN_USE": case "MF_NAMESPACE_CONFLICT":
            return zh ? "该应用标识已关联其他服务。请核对现有应用，或使用独立标识。" : "Another service uses this application key. Check the existing application or use a unique key.";
        case "APPLICATION_ORIGIN_IN_USE": case "APPLICATION_ORIGIN_ALREADY_REGISTERED":
            return zh ? "此地址已登记。请打开已有应用或检查地址。" : "This address is already registered. Open the existing application or check the URL.";
        case "APPLICATION_DECLARATION_INVALID": case "SERVICE_CHECK_INVALID_JSON":
            return zh ? "应用声明格式不正确。请核对声明和应用标识。" : "The declaration is invalid. Check the declaration and application key.";
        case "APPLICATION_DISCOVERY_HTTP_404":
            return zh ? "此地址没有提供应用声明。可检查地址，或选择手动登记。" : "No application declaration was found. Check the URL or register manually.";
        case "APPLICATION_DISCOVERY_ORIGIN_INVALID":
            return zh ? "请输入 HTTP 或 HTTPS 根地址，不要加路径或查询参数。" : "Enter an HTTP or HTTPS origin without a path or query string.";
        case "APPLICATION_DISCOVERY_UNAVAILABLE":
            return zh ? "Core 无法读取应用声明。请检查地址、网络和应用是否运行。" : "Core could not read the declaration. Check the address, network and whether the application is running.";
        case "APPLICATION_KEY_CHANGED":
            return zh ? "新来源的应用标识与已有应用不符。请恢复原标识或新增应用。" : "The source declares a different application key. Restore the original key or add it as a separate application.";
        case "APPLICATION_DIRECTORY_REFERENCED":
            return zh ? "其他服务仍引用此应用的目录或网关入口。请先解除引用。" : "Another service still references this application or its Gateway routes. Remove those references first.";
        case "APPLICATION_DISABLE_BEFORE_REMOVAL":
            return zh ? "请先停用应用声明，再删除。" : "Disable the application declaration before removing it.";
        case "APPLICATION_DEPLOYMENT_IN_PROGRESS":
            return zh ? "此环境有正在执行的部署。请在部署结束后删除声明。" : "Wait for this environment’s deployment to finish before removing the declaration.";
        default: return code;
    }
}
