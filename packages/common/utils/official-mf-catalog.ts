export const OFFICIAL_MF_ROLES = ["shell", "auth", "content", "commerce"] as const;
export type OfficialMfRole = typeof OFFICIAL_MF_ROLES[number];

export const OFFICIAL_MF_GENERATIONS = ["legacy", "mosaic"] as const;
export type OfficialMfGeneration = typeof OFFICIAL_MF_GENERATIONS[number];

export const OFFICIAL_MF_TARGETS = ["browser", "node"] as const;
export type OfficialMfTarget = typeof OFFICIAL_MF_TARGETS[number];

interface OfficialMfAbility {
    readonly legacyId: string;
    readonly mosaicId: string;
    readonly expose: string;
    readonly targets: readonly OfficialMfTarget[];
}

interface OfficialMfDefinition {
    readonly folder: string;
    readonly workspacePackage: string;
    readonly optional: boolean;
    readonly legacyContainer: string;
    readonly mosaicContainer: string;
    readonly abilities: readonly OfficialMfAbility[];
}

const both = ["browser", "node"] as const;
const browser = ["browser"] as const;

/** The official IDs and runtime targets shared by the registry, packaging and SDKs. */
export const OFFICIAL_MF_CATALOG = {
    shell: {
        folder: "shell",
        workspacePackage: "shell",
        optional: false,
        legacyContainer: "mosaic_shell",
        mosaicContainer: "mosaic_official_shell",
        abilities: [
            { legacyId: "platform.shell", mosaicId: "mosaic.shell", expose: "./runtime", targets: both },
            { legacyId: "platform.http", mosaicId: "mosaic.http", expose: "./http", targets: both },
            { legacyId: "platform.navigation", mosaicId: "mosaic.navigation", expose: "./navigation", targets: both },
            { legacyId: "platform.locale", mosaicId: "mosaic.locale", expose: "./locale", targets: both },
            { legacyId: "platform.storage", mosaicId: "mosaic.storage", expose: "./storage", targets: browser },
        ],
    },
    auth: {
        folder: "auth",
        workspacePackage: "auth-sdk",
        optional: false,
        legacyContainer: "mosaic_auth",
        mosaicContainer: "mosaic_official_auth",
        abilities: [
            { legacyId: "auth.client", mosaicId: "mosaic.auth", expose: "./sdk", targets: both },
        ],
    },
    content: {
        folder: "content",
        workspacePackage: "client-sdk",
        optional: false,
        legacyContainer: "mosaic_i18n",
        mosaicContainer: "mosaic_official_content",
        abilities: [
            { legacyId: "site.config", mosaicId: "mosaic.site.config", expose: "./site", targets: both },
            { legacyId: "i18n.messages", mosaicId: "mosaic.i18n", expose: "./sdk", targets: both },
            { legacyId: "content.articles", mosaicId: "mosaic.content.articles", expose: "./articles", targets: both },
            { legacyId: "content.dynamic", mosaicId: "mosaic.content.dynamic", expose: "./dynamic", targets: both },
            { legacyId: "content.entries", mosaicId: "mosaic.content.entries", expose: "./entries", targets: both },
        ],
    },
    commerce: {
        folder: "commerce",
        workspacePackage: "commerce-web-sdk",
        optional: true,
        legacyContainer: "mosaic_commerce",
        mosaicContainer: "mosaic_official_commerce",
        abilities: [
            { legacyId: "commerce.buyer", mosaicId: "mosaic.commerce.buyer", expose: "./buyer", targets: browser },
        ],
    },
} as const satisfies Record<OfficialMfRole, OfficialMfDefinition>;

export type OfficialMfCapability = typeof OFFICIAL_MF_CATALOG[OfficialMfRole]["abilities"][number];
export type LegacyOfficialMfId = OfficialMfCapability["legacyId"];
export type MosaicOfficialMfId = OfficialMfCapability["mosaicId"];

export function officialMfProducer(generation: OfficialMfGeneration, role: OfficialMfRole): string {
    return (generation === "legacy" ? "platform." : "mosaic.") + role;
}

export function officialMfContainer(generation: OfficialMfGeneration, role: OfficialMfRole): string {
    const definition = OFFICIAL_MF_CATALOG[role];
    return generation === "legacy" ? definition.legacyContainer : definition.mosaicContainer;
}

export function officialMfCapabilityId(generation: OfficialMfGeneration, ability: OfficialMfCapability) {
    return generation === "legacy" ? ability.legacyId : ability.mosaicId;
}

export function officialMfTargets(role: OfficialMfRole): OfficialMfTarget[] {
    const abilities: readonly OfficialMfAbility[] = OFFICIAL_MF_CATALOG[role].abilities;
    return OFFICIAL_MF_TARGETS.filter(target => abilities.some(ability => ability.targets.includes(target)));
}

/** Translate a canonical capability name at the host boundary for a pinned legacy projection. */
export function officialMfIdForGeneration(generation: OfficialMfGeneration, id: MosaicOfficialMfId) {
    for (const { abilities } of Object.values(OFFICIAL_MF_CATALOG)) {
        const ability = abilities.find(value => value.mosaicId === id);
        if (ability) return officialMfCapabilityId(generation, ability);
    }
    throw new Error("Unknown official MF capability");
}
