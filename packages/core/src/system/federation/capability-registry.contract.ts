import { BadRequestException, ForbiddenException } from "@nestjs/common";
import {
    OFFICIAL_MF_CATALOG, OFFICIAL_MF_GENERATIONS, OFFICIAL_MF_ROLES,
    officialMfCapabilityId, officialMfContainer, officialMfProducer,
    type OfficialMfGeneration, type OfficialMfRole,
} from "@mosaic-base/common/dist/utils/official-mf-catalog";


export const TARGETS = ["browser", "node"] as const;
export type Target = typeof TARGETS[number];
export interface CapabilityDeclaration {
    id: string;
    major: number;
    description: string;
    usage: string;
    exposes: Partial<Record<Target, string>>;
}
export interface PackageDeclaration {
    version: string;
    targets: Partial<Record<Target, { digest: string; manifest: string }>>;
    capabilities: CapabilityDeclaration[];
}
export interface Publisher {
    id: string;
    key: string;
    official?: boolean;
}
export const OFFICIAL: Record<string, {
    folder: string;
    workspacePackage: string;
    container: string;
    generation: OfficialMfGeneration;
    role: OfficialMfRole;
    optional: boolean;
    exports: Record<string, [string, ...Target[]]>;
}> = Object.fromEntries(OFFICIAL_MF_GENERATIONS.flatMap(generation => OFFICIAL_MF_ROLES.map(role => {
    const stock = OFFICIAL_MF_CATALOG[role];
    return [officialMfProducer(generation, role), {
        folder: stock.folder,
        workspacePackage: stock.workspacePackage,
        container: officialMfContainer(generation, role),
        generation,
        role,
        optional: stock.optional,
        exports: Object.fromEntries(stock.abilities.map(ability => [
            officialMfCapabilityId(generation, ability), [ability.expose, ...ability.targets],
        ])),
    }];
})));

export function officialGeneration(selected: Record<string, string>): OfficialMfGeneration {
    return Object.hasOwn(selected, officialMfProducer("mosaic", "shell")) ? "mosaic" : "legacy";
}

export const SLUG = /^[a-z][a-z0-9-]{0,49}$/;
export const ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
export const DIGEST = /^[a-f0-9]{64}$/;
export const FILE = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]{0,159}\/){0,6}[A-Za-z0-9_][A-Za-z0-9_.-]{0,159}\.(?:js|json|css)$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const manifestPath = "mf-manifest.json";

export function expectedContainer(producer: string, target: Target): string {
    return Object.hasOwn(OFFICIAL, producer)
        ? `${OFFICIAL[producer].container}_${target}`
        : `ext_${Buffer.from(producer, "utf8").toString("hex")}_${target}`;
}

export function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value !== null && typeof value === "object")
        return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
    return JSON.stringify(value);
}

export function record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("MF_EXPECTED_OBJECT");
    return value as Record<string, unknown>;
}

function fields(input: Record<string, unknown>, names: string[]) {
    if (Object.keys(input).some(name => !names.includes(name))) throw new BadRequestException("MF_UNKNOWN_FIELD");
}

function message(value: unknown, limit: number): string {
    if (typeof value !== "string" || !value.trim() || value.length > limit) throw new BadRequestException("MF_INVALID_DESCRIPTION");
    return value.trim();
}

export function normalizePackage(raw: unknown, producer: string, owner: Publisher): PackageDeclaration {
    const stock = Object.hasOwn(OFFICIAL, producer) ? OFFICIAL[producer] : undefined;
    if (producer.length > 100 || !ID.test(producer)) throw new BadRequestException("MF_INVALID_PRODUCER");
    const prefix = `app.${owner.key}.`;
    if (owner.official ? !stock : stock || !producer.startsWith(prefix)) throw new ForbiddenException("MF_PRODUCER_RESERVED");
    const input = record(raw);
    fields(input, ["version", "targets", "capabilities"]);
    const version = input.version;
    if (typeof version !== "string" || version.length > 100 || !(VERSION.test(version) || (owner.official && /^\d+\.\d+\.\d+\+[a-f0-9]{64}$/.test(version))))
        throw new BadRequestException("MF_INVALID_VERSION");
    const rawTargets = record(input.targets), targets: PackageDeclaration["targets"] = {};
    fields(rawTargets, [...TARGETS]);
    for (const target of TARGETS) {
        if (!Object.hasOwn(rawTargets, target)) continue;
        const item = record(rawTargets[target]);
        fields(item, ["digest", "manifest"]);
        if (typeof item.digest !== "string" || !DIGEST.test(item.digest) || item.manifest !== manifestPath)
            throw new BadRequestException("MF_INVALID_ASSET_REFERENCE");
        targets[target] = { digest: item.digest, manifest: manifestPath };
    }
    if (!Array.isArray(input.capabilities) || !input.capabilities.length || input.capabilities.length > 64)
        throw new BadRequestException("MF_INVALID_CAPABILITIES");
    const capabilities = input.capabilities.map(rawCapability => {
        const item = record(rawCapability);
        fields(item, ["id", "major", "description", "usage", "exposes"]);
        if (typeof item.id !== "string" || !ID.test(item.id) || item.id.length > 150) throw new BadRequestException("MF_INVALID_CAPABILITY");
        if (stock ? !Object.hasOwn(stock.exports, item.id) : !item.id.startsWith(prefix)) throw new ForbiddenException("MF_CAPABILITY_RESERVED");
        if (typeof item.major !== "number" || !Number.isSafeInteger(item.major) || item.major < 1 || item.major > 9999)
            throw new BadRequestException("MF_INVALID_CONTRACT");
        const rawExposes = record(item.exposes), exposes: CapabilityDeclaration["exposes"] = {};
        fields(rawExposes, [...TARGETS]);
        for (const target of TARGETS) {
            if (!Object.hasOwn(rawExposes, target)) continue;
            const expose = rawExposes[target];
            if (!targets[target] || typeof expose !== "string" || !/^\.\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(expose))
                throw new BadRequestException("MF_INVALID_EXPOSE");
            exposes[target] = expose;
        }
        if (!Object.keys(exposes).length) throw new BadRequestException("MF_MISSING_TARGET");
        if (stock) {
            const [expose, ...supported] = stock.exports[item.id];
            if (TARGETS.some(target => exposes[target] !== (supported.includes(target) ? expose : undefined)))
                throw new BadRequestException("MF_OFFICIAL_EXPORT_CHANGED");
        }
        return { id: item.id, major: item.major, description: message(item.description, 800), usage: message(item.usage, 4000), exposes };
    }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    if (new Set(capabilities.map(cap => cap.id)).size !== capabilities.length ||
        TARGETS.some(target => Boolean(targets[target]) !== capabilities.some(cap => cap.exposes[target])) ||
        (stock && capabilities.length !== Object.keys(stock.exports).length)) throw new BadRequestException("MF_INCOMPLETE_PACKAGE");
    return { version, targets, capabilities };
}
