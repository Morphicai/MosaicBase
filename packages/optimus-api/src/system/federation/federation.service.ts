import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { Connection, EntityManager } from "typeorm";
import {
    FederationApplicationEntity,
    FederationApplicationInput,
    FederationModuleEntity,
    FederationModuleInput,
    FederationTarget,
    ApplicationSelection,
} from "./federation.entity";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";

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

@Injectable()
export class FederationService {
    constructor(private readonly connection: Connection) {}
    private queue: Promise<unknown> = Promise.resolve();
    private transaction<T>(work: (tx: EntityManager) => Promise<T>): Promise<T> {
        const execute = () => this.connection.transaction("SERIALIZABLE", work);
        // SQLite uses one connection; overlapping BEGINs would nest incorrectly.
        if (this.connection.options.type !== "better-sqlite3" && this.connection.options.type !== "sqlite")
            return execute();
        const result = this.queue.then(execute, execute);
        this.queue = result.then(
            () => undefined,
            () => undefined
        );
        return result;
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
        return this.transaction(async (tx) => {
            const repo = tx.getRepository(FederationModuleEntity),
                existing = await repo.findOne(moduleKey);
            if (create && existing) throw new ConflictException("MF key already exists");
            if (!create && !existing) throw new NotFoundException("MF module not found");
            if (
                existing &&
                fields.target !== existing.target &&
                (await tx.getRepository(FederationApplicationEntity).find()).some((app) =>
                    references(app.config).includes(moduleKey)
                )
            )
                throw new ConflictException("Cannot change target of a referenced module");
            return repo.save({ key: moduleKey, ...fields });
        });
    }
    async removeModule(value: string) {
        const moduleKey = key(value);
        return this.transaction(async (tx) => {
            const repo = tx.getRepository(FederationModuleEntity);
            if (!(await repo.findOne(moduleKey))) throw new NotFoundException("MF module not found");
            if (
                (await tx.getRepository(FederationApplicationEntity).find()).some((app) =>
                    references(app.config).includes(moduleKey)
                )
            )
                throw new ConflictException("MF module is referenced by an application");
            await repo.delete(moduleKey);
            return null;
        });
    }
    async listApplications() {
        return (await this.connection.getRepository(FederationApplicationEntity).find({ order: { appId: "ASC" } })).map(
            (row) => ({ appId: row.appId, ...row.config })
        );
    }
    async getApplication(value: string) {
        const row = await this.connection.getRepository(FederationApplicationEntity).findOne(key(value));
        if (!row) throw new NotFoundException("Application not found");
        return { appId: row.appId, ...row.config };
    }
    async saveApplication(value: string, input: unknown) {
        const appId = key(value),
            config = appInput(input);
        return this.transaction(async (tx) => {
            if (
                config.ownerServiceKey &&
                !(await tx.getRepository(ServiceRegistryEntity).findOne({ key: config.ownerServiceKey }))
            )
                throw new BadRequestException("Owner service is not registered");
            for (const target of ["browser", "node"] as const) {
                const part = config[target];
                if (!part) continue;
                for (const moduleKey of [part.shell, ...Object.values(part.bindings)]) {
                    const module = await tx.getRepository(FederationModuleEntity).findOne(moduleKey);
                    if (!module || module.target !== target)
                        throw new BadRequestException(`Missing or wrong-target module: ${moduleKey}`);
                }
            }
            await tx.getRepository(FederationApplicationEntity).save({ appId, config });
            return { appId, ...config };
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
        const modules: Record<string, FederationModuleEntity> = {};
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
