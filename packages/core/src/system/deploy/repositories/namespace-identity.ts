import type { ProviderNamespace } from "@mosaic-base/repository-provider";

function fullPath(path: string): string | undefined {
    const segments = path.normalize("NFC").split("/");
    if (segments.some(segment => !segment || segment === "." || segment === ".." || /[\\\s\x00-\x1f\x7f]/.test(segment)))
        return undefined;
    return segments.join("/");
}

export function sameRepositoryNamespace(expected: ProviderNamespace, observed: ProviderNamespace): boolean {
    const expectedPath = fullPath(expected.path);
    return expectedPath !== undefined && expectedPath === fullPath(observed.path) && expected.id === observed.id
        && expected.kind === observed.kind && expected.parentId === observed.parentId && expected.depth === observed.depth;
}
