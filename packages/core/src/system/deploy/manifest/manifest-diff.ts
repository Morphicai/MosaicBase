import { AppManifest } from "./manifest";

/**
 * Only domain changes affect deployment approval. Runtime grants are reviewed independently.
 */

export interface ManifestDiff {
    /** 审批相关:true 时应用 × 环境重新进入待审批。 */
    approvalRelevant: boolean;
    domains: { added: string[]; removed: string[] };
    /** 非审批字段(构建/env/volumes/name 等)是否变化。 */
    otherChanged: boolean;
}

/** 把按环境域名声明拍平成「env:domain」全集,便于增删对比。 */
function flattenDomains(manifest: AppManifest): Set<string> {
    const set = new Set<string>();
    for (const [env, domains] of Object.entries(manifest.domains)) {
        for (const domain of domains) set.add(`${env}:${domain}`);
    }
    return set;
}

/** 非审批字段的规范化比较基准(键序无关)。 */
function nonApprovalView(manifest: AppManifest): string {
    return JSON.stringify({
        name: manifest.name,
        displayName: manifest.displayName,
        services: manifest.services,
        env: manifest.env,
    });
}

/**
 * 计算相邻部署间的 manifest 声明 diff。
 * prev 为基线(最近一次已审批/已部署的解析结果),next 为新声明。
 */
export function diffManifests(prev: AppManifest, next: AppManifest): ManifestDiff {
    const prevDomains = flattenDomains(prev);
    const nextDomains = flattenDomains(next);
    const domainsAdded = [...nextDomains].filter((d) => !prevDomains.has(d));
    const domainsRemoved = [...prevDomains].filter((d) => !nextDomains.has(d));

    const approvalRelevant = domainsAdded.length > 0 || domainsRemoved.length > 0;

    return {
        approvalRelevant,
        domains: { added: domainsAdded, removed: domainsRemoved },
        otherChanged: nonApprovalView(prev) !== nonApprovalView(next),
    };
}
