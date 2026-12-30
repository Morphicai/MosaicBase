import { OFFICIAL_MF_CATALOG, OFFICIAL_MF_ROLES, officialMfContainer, officialMfIdForGeneration,
  officialMfProducer, type MosaicOfficialMfId, type OfficialMfCapability, type OfficialMfGeneration } from '@mosaic-base/common/dist/utils/official-mf-catalog';
import type { Bootstrap, ModuleDefinition, SdkRegistry, Shell, Target } from './contracts';

type Generation = Pick<Bootstrap, 'generation'>;
type SelectedId<K extends MosaicOfficialMfId> = K | Extract<OfficialMfCapability, { mosaicId: K }>['legacyId'];

export function registryGeneration(projection: Generation): OfficialMfGeneration {
  const generation = projection.generation === undefined ? 'legacy' : projection.generation;
  if (generation !== 'legacy' && generation !== 'mosaic') throw new Error('Unsupported official MF generation');
  return generation;
}

/** Resolve the native ID in one pinned projection, without introducing aliases in the Shell. */
export function officialCapability<K extends MosaicOfficialMfId>(bootstrap: Generation, id: K): SelectedId<K> {
  return officialMfIdForGeneration(registryGeneration(bootstrap), id) as SelectedId<K>;
}

export function officialModule(bootstrap: Bootstrap, id: MosaicOfficialMfId): ModuleDefinition | undefined {
  const key = officialCapability(bootstrap, id);
  return Object.hasOwn(bootstrap.bindings, key) ? bootstrap.modules[bootstrap.bindings[key]] : undefined;
}

export function getOfficialSdk<K extends keyof SdkRegistry & MosaicOfficialMfId>(
  shell: Shell, bootstrap: Generation, id: K,
): Promise<SdkRegistry[K]> {
  return (shell.getSdk as (id: string) => Promise<SdkRegistry[K]>)(officialCapability(bootstrap, id));
}

export function assertRegistryNamespace(generation: OfficialMfGeneration, ids: Iterable<string>) {
  const legacyIds = new Set<string>(Object.values(OFFICIAL_MF_CATALOG).flatMap(({ abilities }) =>
    abilities.map(ability => ability.legacyId)));
  for (const id of ids) {
    if ((generation === 'mosaic' && legacyIds.has(id)) || (generation === 'legacy' && id.startsWith('mosaic.')))
      throw new Error('Mixed official MF generations');
  }
}

export function expectedOfficialContainer(producer: string | undefined, target: Target) {
  if (!producer) return undefined;
  for (const generation of ['legacy', 'mosaic'] as const) {
    for (const role of OFFICIAL_MF_ROLES) {
      if (producer === officialMfProducer(generation, role)) return officialMfContainer(generation, role) + '_' + target;
    }
  }
  return undefined;
}

/** Official SDK settings retain the storage namespace shared with retained legacy documents. */
export function capabilityStorageKey(id: string) {
  for (const { abilities } of Object.values(OFFICIAL_MF_CATALOG)) {
    const ability = abilities.find(value => value.mosaicId === id);
    if (ability) return ability.legacyId;
  }
  return id;
}
