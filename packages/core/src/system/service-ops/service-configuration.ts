import { BadRequestException, ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { isDeepStrictEqual } from "util";
import { ServiceRegistryEntity } from "./service-registry.entity";

export interface ServiceConfigurationBaseline {
    expectedRevision: number;
    expectedServiceId?: number;
}
export function assertServiceBaseline(row: ServiceRegistryEntity | null, baseline: ServiceConfigurationBaseline): void {
    if (!baseline || !Number.isSafeInteger(baseline.expectedRevision) || baseline.expectedRevision < 0 || baseline.expectedRevision >= 2147483647 ||
        baseline.expectedRevision > 0 && (!Number.isSafeInteger(baseline.expectedServiceId) || baseline.expectedServiceId! < 1))
        throw new BadRequestException("SERVICE_CONFIGURATION_BASELINE_REQUIRED");
    // Identity also binds the revision to this incarnation of a directory key.
    if (row ? row.id !== baseline.expectedServiceId || row.configurationRevision !== baseline.expectedRevision : baseline.expectedRevision !== 0)
        throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
    if (row?.configurationRevision >= 2147483646) throw new ServiceUnavailableException("SERVICE_CONFIGURATION_REVISION_EXHAUSTED");
}
const CONFIGURATION_FIELDS = ["name", "baseUrl", "healthPath", "metricsPath", "toolsPath", "enabled", "entryType", "embedUrl", "adminEsmApp", "menuTitle", "menuTitleReference", "menuIcon", "scope", "permCode", "permCodes", "pathPattern", "pageEntryName", "portalAsset", "portalVisibility", "gatewayTargets", "trustLevel", "grants", "parentKey", "manifest"];
export function changesServiceConfiguration(row: ServiceRegistryEntity, patch: Record<string, unknown>): boolean {
    return CONFIGURATION_FIELDS.some(field => Object.hasOwn(patch, field) && !isDeepStrictEqual(row[field], patch[field]));
}
