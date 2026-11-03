/**
 * P1 任务 1.2：来源层存量 loginDomains/ssoEnforced 一次性迁移到派生方式(LoginMethod)。
 *
 * 语义(D2)：方式层是消费策略唯一权威。对每条启用中、来源行 publicConfig 携带
 * loginDomains/ssoEnforced 的 integration，找到其派生的启用中 client 域方式：
 *   - 恰好一条 → 把策略合并进该方式行(方式行已声明时跳过该行,人工处理)；
 *   - 多条 → 不动,列入人工清单(策略归属需要人来判定)；
 * 迁移完成后从来源行删除两个策略键。
 *
 * 用法（先 dry-run 看对账，再加 --execute 落库）：
 *   node --require ts-node/register scripts/migrate-login-policy-to-methods.ts --dry-run
 *   node --require ts-node/register scripts/migrate-login-policy-to-methods.ts --execute
 *
 * 幂等：来源行已不含策略键的行跳过；方式行已含相同声明的不重写。
 */
import "reflect-metadata";
import { createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { AuthProviderIntegrationEntity } from "../src/system/client-auth/onboarding/auth-provider-integration.entity";
import { AuthConnectionEntity } from "../src/system/client-auth/entities/auth-connection.entity";
import { ClientUserEntity } from "../src/business/client-user/entities/client-user.entity";
import { AuthRealmEntity } from "../src/system/client-auth/entities/auth-realm.entity";
import { AuthRealmConnectionEntity } from "../src/system/client-auth/entities/auth-realm-connection.entity";
import { AuthIdentityDomainEntity } from "../src/system/client-auth/entities/auth-identity-domain.entity";
import { AuthCredentialEntity } from "../src/system/client-auth/entities/auth-credential.entity";
import { AuthExternalIdentityEntity } from "../src/system/client-auth/entities/auth-external-identity.entity";
import { AuthTransactionEntity } from "../src/system/client-auth/entities/auth-transaction.entity";
import { AuthOnboardingRunEntity } from "../src/system/client-auth/onboarding/auth-onboarding-run.entity";
import { AuthOnboardingPlanEntity } from "../src/system/client-auth/onboarding/auth-onboarding-plan.entity";

const EXECUTE = process.argv.includes("--execute");
const DRY_RUN = !EXECUTE || process.argv.includes("--dry-run");

interface ReconcileLine {
    integrationKey: string;
    integrationId: string;
    declaredDomains: string[];
    ssoEnforced: boolean;
    derivedClientMethods: number;
    action: "migrate" | "skip-clean" | "skip-manual" | "noop";
    note: string;
}

function readDomains(config: Record<string, unknown> | null | undefined): string[] {
    const raw = config?.loginDomains;
    if (!Array.isArray(raw)) return [];
    return Array.from(new Set(raw.filter((v): v is string => typeof v === "string").map((v) => v.trim().toLowerCase()).filter(Boolean)));
}

async function main() {
    const database = await createConnection(createDatabaseConfig({
        entities: [ClientUserEntity, AuthConnectionEntity, AuthExternalIdentityEntity, AuthRealmEntity, AuthRealmConnectionEntity,
            AuthIdentityDomainEntity, AuthCredentialEntity, AuthProviderIntegrationEntity, AuthOnboardingRunEntity, AuthOnboardingPlanEntity, AuthTransactionEntity],
    }) as never);
    const integrations = database.getRepository(AuthProviderIntegrationEntity);
    const connections = database.getRepository(AuthConnectionEntity);
    const lines: ReconcileLine[] = [];

    const sources = await integrations.find();
    for (const source of sources) {
        const declaredDomains = readDomains(source.publicConfig);
        const ssoEnforced = source.publicConfig?.ssoEnforced === true;
        const base = { integrationKey: source.integrationKey, integrationId: String(source.integrationId), declaredDomains, ssoEnforced };
        if (!declaredDomains.length && !ssoEnforced) {
            lines.push({ ...base, derivedClientMethods: 0, action: "noop", note: "来源行无策略键" });
            continue;
        }
        const derived = (await connections.find({ where: { integrationId: source.integrationId as never } }))
            .filter((c) => c.enabled && !c.archivedAt && (c as unknown as Record<string, unknown>).entryDomain !== "admin");
        if (derived.length === 0) {
            lines.push({ ...base, derivedClientMethods: 0, action: "skip-manual", note: "来源声明了策略但无启用中的 client 域派生方式——需人工决定策略去向" });
            continue;
        }
        if (derived.length > 1) {
            lines.push({ ...base, derivedClientMethods: derived.length, action: "skip-manual", note: "多条派生方式,策略归属需人工判定" });
            continue;
        }
        const target = derived[0];
        const existing = readDomains(target.publicConfig);
        const targetEnforced = target.publicConfig?.ssoEnforced === true;
        if (existing.length || targetEnforced) {
            lines.push({ ...base, derivedClientMethods: 1, action: "skip-manual", note: `方式行已自行声明(${existing.join(",") || "-"}${targetEnforced ? "+enforced" : ""}),与来源声明可能不一致——人工对账` });
            continue;
        }
        lines.push({ ...base, derivedClientMethods: 1, action: "migrate", note: `→ ${target.connectionKey}` });
        if (!DRY_RUN) {
            target.publicConfig = { ...(target.publicConfig || {}), loginDomains: declaredDomains, ...(ssoEnforced ? { ssoEnforced: true } : {}) };
            await connections.save(target);
        }
    }

    // 清理来源行策略键(无论是否 migrate 成功——方式层已是唯一权威,来源键不再读取)
    for (const source of sources) {
        if (!source.publicConfig || (!("loginDomains" in source.publicConfig) && !("ssoEnforced" in source.publicConfig))) continue;
        if (!DRY_RUN) {
            const { loginDomains: _d, ssoEnforced: _e, ...rest } = source.publicConfig;
            source.publicConfig = rest;
            await integrations.save(source);
        }
        const line = lines.find((l) => l.integrationKey === source.integrationKey);
        if (line && line.action === "noop") line.action = "skip-clean";
    }

    console.log(`\n=== 登录策略迁移对账报告（${DRY_RUN ? "DRY-RUN 未落库" : "EXECUTE 已落库"}）===`);
    for (const line of lines.filter((l) => l.action !== "noop")) {
        console.log(`[${line.action}] ${line.integrationKey}: domains=[${line.declaredDomains.join(",")}] enforced=${line.ssoEnforced} 派生方式=${line.derivedClientMethods} — ${line.note}`);
    }
    const summary = lines.reduce((acc, l) => ({ ...acc, [l.action]: (acc[l.action] || 0) + 1 }), {} as Record<string, number>);
    console.log("汇总:", JSON.stringify(summary));
    const manual = lines.filter((l) => l.action === "skip-manual");
    if (manual.length) {
        console.error(`\n有 ${manual.length} 行需要人工处理,请先解决再重跑。`);
        process.exitCode = 2;
    }
    await database.close();
}

main().catch((error) => { console.error(error); process.exit(1); });
