import { AppManifest, ManifestGrant } from "./manifest";

/**
 * 声明 diff(方案 v7 §11,openspec app-deploy-manifest)。
 *
 * 声明 diff 是集成再审批的唯一触发器:仅 grants 或 domains 变化计为
 * 审批相关 diff;构建/env/volumes 等其它字段变化只记录 otherChanged,
 * 不触发再审批。grant 身份 = (code, reason) 全文——用途说明是审批依据,
 * 改文案视为声明变化(fail-closed)。
 */

export interface ManifestDiff {
    /** 审批相关:true 时应用 × 环境重新进入待审批。 */
    approvalRelevant: boolean;
    domains: { added: string[]; removed: string[] };
    grants: { added: ManifestGrant[]; removed: ManifestGrant[] };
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

function grantKey(g: ManifestGrant): string {
    return `${g.code} ${g.reason}`;
}

/** 非审批字段的规范化比较基准(键序无关)。 */
function nonApprovalView(manifest: AppManifest): string {
    return JSON.stringify({
        name: manifest.name,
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

    const prevGrants = new Map(prev.grants.map((g) => [grantKey(g), g]));
    const nextGrants = new Map(next.grants.map((g) => [grantKey(g), g]));
    const grantsAdded = [...nextGrants.values()].filter((g) => !prevGrants.has(grantKey(g)));
    const grantsRemoved = [...prevGrants.values()].filter((g) => !nextGrants.has(grantKey(g)));

    const approvalRelevant = domainsAdded.length > 0 || domainsRemoved.length > 0
        || grantsAdded.length > 0 || grantsRemoved.length > 0;

    return {
        approvalRelevant,
        domains: { added: domainsAdded, removed: domainsRemoved },
        grants: { added: grantsAdded, removed: grantsRemoved },
        otherChanged: nonApprovalView(prev) !== nonApprovalView(next),
    };
}
