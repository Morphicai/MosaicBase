import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
} from "@nestjs/common";
import { Connection, EntityManager } from "typeorm";
import {
    FederationApplicationEntity,
    FederationRevisionState,
    FederationApplicationInput,
    FederationModuleEntity,
    FederationModuleInput,
    FederationTarget,
    ApplicationSelection,
} from "./historical-federation.entity";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { serializeSqliteTransaction } from "../../../shared/database/transaction";
import { setTimeout as pause } from "timers/promises";

const slug = /^[a-z][a-z0-9-]{0,49}$/;
const capability = /^[a-z][a-zA-Z0-9_.-]{0,99}$/;
function object(value: unknown): Record<string, any> {
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new BadRequestException("Expected a configuration object");
    return value as Record<string, any>;
}
function key(value: unknown): string {
    if (typeof value !== "string" || !slug.test(value))
        throw new BadRequestException("Expected a lowercase key, at most 50 characters");
    return value;
}
function name(value: unknown): string {
    if (typeof value !== "string" || !value.trim() || value.length > 100)
        throw new BadRequestException("Name is required (at most 100 characters)");
    return value.trim();
}
function enabled(value: unknown): boolean {
    if (typeof value !== "boolean") throw new BadRequestException("Enabled must be a boolean");
    return value;
}
function only(input: Record<string, unknown>, fields: string[]) {
    if (Object.keys(input).some(field => !fields.includes(field))) throw new BadRequestException("MF_INPUT_INVALID");
}
function revision(value: unknown, minimum = 1): number {
    if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) >= 2147483647) throw new BadRequestException("MF_REVISION_REQUIRED");
    return Number(value);
}
function moduleInput(value: unknown): FederationModuleInput {
    const input = object(value);
    if (input.target !== "browser" && input.target !== "node")
        throw new BadRequestException("Target must be browser or node");
    if (typeof input.entry !== "string" || input.entry.length > 2000)
        throw new BadRequestException("MF manifest URL is required");
    let url: URL;
    try {
        url = new URL(input.entry);
    } catch {
        throw new BadRequestException("MF entry must be an absolute HTTP(S) manifest URL");
    }
    if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.hash ||
        !url.pathname.endsWith(".json")
    )
        throw new BadRequestException("MF entry must be an HTTP(S) manifest URL without credentials or fragment");
    if (typeof input.expose !== "string" || !/^\.\/[a-zA-Z0-9_/-]{1,148}$/.test(input.expose))
        throw new BadRequestException("Expected ./export");
    return {
        name: name(input.name),
        target: input.target,
        entry: url.href,
        expose: input.expose,
        enabled: enabled(input.enabled),
    };
}
function selection(value: unknown): ApplicationSelection {
    const input = object(value),
        bindings = object(input.bindings);
    only(input, ["shell", "bindings"]);
    if (Object.keys(bindings).length > 100)
        throw new BadRequestException("At most 100 capabilities per application target");
    const entries = Object.entries(bindings).map(([cap, module]) => {
        if (!capability.test(cap)) throw new BadRequestException("Invalid capability name");
        return [cap, key(module)];
    });
    return { shell: key(input.shell), bindings: Object.fromEntries(entries) };
}
function appInput(value: unknown): FederationApplicationInput {
    const input = object(value);
    const ownerServiceKey =
        input.ownerServiceKey == null || input.ownerServiceKey === "" ? null : key(input.ownerServiceKey);
    const node = input.node == null ? null : selection(input.node);
    if (node && !ownerServiceKey) throw new BadRequestException("Node applications require an owner service");
    return {
        name: name(input.name),
        enabled: enabled(input.enabled),
        ownerServiceKey,
        browser: selection(input.browser),
        node,
    };
}
function references(config: FederationApplicationInput): string[] {
    return [config.browser, config.node]
        .filter(Boolean)
        .flatMap((part) => [part!.shell, ...Object.values(part!.bindings)]);
}
function entryKeys(value: unknown): string[] {
    if (!Array.isArray(value) || value.length > 32) throw new BadRequestException("At most 32 associated service entries");
    return [...new Set(value.map(key))].sort();
}
function applicationEntries(row: FederationApplicationEntity): string[] {
    // The owner is an existing direct relationship, not an inferred extra entry.
    return [...new Set([...(row.config.ownerServiceKey ? [row.config.ownerServiceKey] : []), ...(row.entryServiceKeys ?? [])])].sort();
}

@Injectable()
export class FederationService {
    constructor(private readonly connection: Connection) {}
    private async nextRevision(tx: EntityManager, kind: "module" | "application", key: string, current: number): Promise<number> {
        const repo = tx.getRepository(FederationRevisionState), state = await repo.findOne({kind, key});
        if (!state) {
            if (current !== 0) throw new ServiceUnavailableException("MF_REVISION_STATE_MISSING");
            await repo.insert({kind, key, lastRevision:1});
            return 1;
        }
        if (current !== 0 && current !== state.lastRevision) throw new ServiceUnavailableException("MF_REVISION_STATE_INVALID");
        if (state.lastRevision >= 2147483646) throw new ServiceUnavailableException("MF_REVISION_EXHAUSTED");
        const next = state.lastRevision + 1;
        const result = await repo.update({kind, key, lastRevision:state.lastRevision}, {lastRevision:next});
        if (result.affected !== 1) throw new ConflictException("MF_REVISION_CONFLICT");
        return next;
    }
    private transaction<T>(work: (tx: EntityManager) => Promise<T>): Promise<T> {
        return serializeSqliteTransaction(this.connection, async () => {
            for (let attempt = 0; attempt < 8; attempt++) {
                try { return await this.connection.transaction("SERIALIZABLE", work); }
                catch (error) {
                    const code = error?.driverError?.code || error?.code;
                    if (["ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(code)) throw new ConflictException("MF_REVISION_CONFLICT");
                    if (!["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(code)) throw error;
                    await pause(5 * (attempt + 1));
                }
            }
            throw new ServiceUnavailableException("MF_CONFIGURATION_BUSY");
        });
    }
    listModules() {
        return this.connection.getRepository(FederationModuleEntity).find({ order: { key: "ASC" } });
    }
    async getModule(value: string) {
        const row = await this.connection.getRepository(FederationModuleEntity).findOne(key(value));
        if (!row) throw new NotFoundException("MF module not found");
        return row;
    }
    async saveModule(value: string, input: unknown, create = false) {
        const moduleKey = key(value),
            fields = moduleInput(input);
        const data = object(input);
        only(data, ["key", "name", "target", "entry", "expose", "enabled", ...(create ? [] : ["expectedRevision"])]);
        if (data.key !== undefined && data.key !== moduleKey) throw new BadRequestException("MF_KEY_MISMATCH");
        const expected = create ? 0 : revision(data.expectedRevision);
        return this.transaction(async (tx) => {
            const repo = tx.getRepository(FederationModuleEntity),
                existing = await repo.findOne(moduleKey);
            if (create && existing) throw new ConflictException("MF key already exists");
            if (!create && !existing) throw new NotFoundException("MF module not found");
            if (existing && existing.rowRevision !== expected) throw new ConflictException("MF_REVISION_CONFLICT");
            if (
                existing &&
                fields.target !== existing.target &&
                (await tx.getRepository(FederationApplicationEntity).find()).some((app) =>
                    references(app.config).includes(moduleKey)
                )
            )
                throw new ConflictException("Cannot change target of a referenced module");
            const next = await this.nextRevision(tx,"module",moduleKey,existing?.rowRevision ?? 0);
            if (create) await repo.insert({ key: moduleKey, ...fields, rowRevision: next });
            else {
                const result = await repo.update({ key: moduleKey, rowRevision: expected }, { ...fields, rowRevision: next });
                if (result.affected !== 1) throw new ConflictException("MF_REVISION_CONFLICT");
            }
            return { key: moduleKey, ...fields, rowRevision: next };
        });
    }
    async removeModule(value: string, input: unknown) {
        const moduleKey = key(value), data = object(input);
        only(data, ["expectedRevision"]); const expected = revision(data.expectedRevision);
        return this.transaction(async (tx) => {
            const repo = tx.getRepository(FederationModuleEntity);
            const current = await repo.findOne(moduleKey);
            if (!current) throw new NotFoundException("MF module not found");
            if (current.rowRevision !== expected) throw new ConflictException("MF_REVISION_CONFLICT");
            if (
                (await tx.getRepository(FederationApplicationEntity).find()).some((app) =>
                    references(app.config).includes(moduleKey)
                )
            )
                throw new ConflictException("MF module is referenced by an application");
            const result = await repo.delete({ key: moduleKey, rowRevision: expected });
            if (result.affected !== 1) throw new ConflictException("MF_REVISION_CONFLICT");
            return null;
        });
    }
    async listApplications() {
        return (await this.connection.getRepository(FederationApplicationEntity).find({ order: { appId: "ASC" } })).map(
            (row) => ({ appId: row.appId, ...row.config, entryServiceKeys: applicationEntries(row), rowRevision: row.rowRevision })
        );
    }
    async getApplication(value: string) {
        const row = await this.connection.getRepository(FederationApplicationEntity).findOne(key(value));
        if (!row) throw new NotFoundException("Application not found");
        return { appId: row.appId, ...row.config, entryServiceKeys: applicationEntries(row), rowRevision: row.rowRevision };
    }
    async saveApplication(value: string, input: unknown) {
        const appId = key(value),
            config = appInput(input);
        const data = object(input);
        only(data, ["appId", "name", "enabled", "ownerServiceKey", "entryServiceKeys", "browser", "node", "expectedRevision"]);
        if (data.appId !== undefined && data.appId !== appId) throw new BadRequestException("MF_KEY_MISMATCH");
        const expected = revision(data.expectedRevision, 0);
        return this.transaction(async (tx) => {
            const repo = tx.getRepository(FederationApplicationEntity), current = await repo.findOne(appId);
            if ((current?.rowRevision ?? 0) !== expected) throw new ConflictException("MF_REVISION_CONFLICT");
            // Updating MF selection need not edit unrelated operations metadata.
            const extras = data.entryServiceKeys === undefined ? current?.entryServiceKeys ?? [] : entryKeys(data.entryServiceKeys);
            const related = [...new Set([...(config.ownerServiceKey ? [config.ownerServiceKey] : []), ...extras])].sort();
            if (related.length > 32) throw new BadRequestException("At most 32 associated service entries including the owner");
            for (const serviceKey of related) {
                if (!await tx.getRepository(ServiceRegistryEntity).findOne({ key: serviceKey })) throw new BadRequestException(`Associated service is not registered: ${serviceKey}`);
            }
            for (const target of ["browser", "node"] as const) {
                const part = config[target];
                if (!part) continue;
                for (const moduleKey of [part.shell, ...Object.values(part.bindings)]) {
                    const module = await tx.getRepository(FederationModuleEntity).findOne(moduleKey);
                    if (!module || module.target !== target)
                        throw new BadRequestException(`Missing or wrong-target module: ${moduleKey}`);
                }
            }
            const next = await this.nextRevision(tx,"application",appId,current?.rowRevision ?? 0);
            const entryServiceKeys = related.filter(serviceKey => serviceKey !== config.ownerServiceKey);
            if (!current) await repo.insert({ appId, config, entryServiceKeys, rowRevision: next });
            else {
                const result = await repo.update({ appId, rowRevision: expected }, { config, entryServiceKeys, rowRevision: next });
                if (result.affected !== 1) throw new ConflictException("MF_REVISION_CONFLICT");
            }
            return { appId, ...config, entryServiceKeys: related, rowRevision: next };
        });
    }
    async removeApplication(value: string, input: unknown) {
        const appId = key(value), data = object(input);
        only(data, ["expectedRevision"]); const expected = revision(data.expectedRevision);
        return this.transaction(async tx => {
            const repo = tx.getRepository(FederationApplicationEntity), current = await repo.findOne(appId);
            if (!current) throw new NotFoundException("Application not found");
            if (current.rowRevision !== expected) throw new ConflictException("MF_REVISION_CONFLICT");
            const result = await repo.delete({ appId, rowRevision: expected });
            if (result.affected !== 1) throw new ConflictException("MF_REVISION_CONFLICT");
            return null;
        });
    }
    private async enabledApplication(tx: EntityManager, appId: string) {
        const application = await tx.getRepository(FederationApplicationEntity).findOne(key(appId));
        if (!application?.config.enabled) throw new NotFoundException("Application not available");
        if (application.config.ownerServiceKey) {
            const owner = await tx
                .getRepository(ServiceRegistryEntity)
                .findOne({ key: application.config.ownerServiceKey });
            if (!owner || owner.enabled === false) throw new NotFoundException("Application not available");
        }
        return application;
    }
    private async project(tx: EntityManager, app: FederationApplicationEntity, target: FederationTarget) {
        const part = app.config[target];
        if (!part) throw new NotFoundException("Application target not available");
        const modules: Record<string, FederationModuleInput & { key: string }> = {};
        for (const moduleKey of [...new Set([part.shell, ...Object.values(part.bindings)])]) {
            const row = await tx.getRepository(FederationModuleEntity).findOne(moduleKey);
            if (!row || row.target !== target)
                throw new BadRequestException("Application references an unavailable target");
            // Explicit fields only: never serialize database rows or other-target entries.
            modules[moduleKey] = {
                key: row.key,
                name: row.name,
                target: row.target,
                entry: row.entry,
                expose: row.expose,
                enabled: row.enabled,
            };
        }
        return { appId: app.appId, target, shell: part.shell, bindings: part.bindings, modules };
    }
    browserBootstrap(appId: string) {
        return this.transaction(async (tx) => this.project(tx, await this.enabledApplication(tx, appId), "browser"));
    }
    nodeBootstrap(appId: string, serviceKey: string) {
        return this.transaction(async (tx) => {
            const app = await this.enabledApplication(tx, appId);
            if (app.config.ownerServiceKey !== serviceKey)
                throw new ForbiddenException("Application belongs to another service");
            return { node: await this.project(tx, app, "node"), browser: await this.project(tx, app, "browser") };
        });
    }
}
