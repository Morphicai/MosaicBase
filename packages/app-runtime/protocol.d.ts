export type ApplicationEntry =
  | { id: string; type: "page"; pathPattern: string; basePath?: string; entryName?: string }
  | { id: string; type: "asset"; pathPattern: string; basePath: string }
  | { id: string; type: "publicApi" | "internalApi"; scope: string; basePath: string }
  | { id: string; type: "admin"; scope?: string; embedPath: string; esmApp?: true; permission: string; permCodes?: string[]; menuTitle?: string; menuIcon?: string };

export interface ApplicationDeclaration {
  manifestVersion: 2;
  appKey: string;
  name: string;
  description?: string;
  healthPath?: string;
  install?: { required: boolean; version?: number };
  entries: ApplicationEntry[];
  permissions?: Record<string, string[] | { purpose: string; actions: Record<string, { source: "explicit" | "derived" }> }>;
  requests?: { code: string; reason: string }[];
  sdkRequirements?: { id: string; target: Target; major: number }[];
  mfReleases?: string[];
}

export type Target = "browser" | "node";
export interface MfTargetIndex { digest: string; manifest: "mf-manifest.json"; files: Record<string, string> }
export interface MfRelease {
  releaseVersion: 1;
  producer: string;
  version: string;
  targets: Partial<Record<Target, MfTargetIndex>>;
  capabilities: { id: string; major: number; description: string; usage: string; exposes: Partial<Record<Target, string>> }[];
}

export const MANIFEST_PATH: "/.well-known/mosaic-manifest";
export const MF_PATH: "/.well-known/mosaic-mf/";
export const TARGETS: readonly Target[];
export function parseApplicationDeclaration(value: unknown): ApplicationDeclaration;
export function applicationFingerprints(app: ApplicationDeclaration): { integration: string; discovery: string };
export function parseMfRelease(value: unknown, reference?: string): MfRelease;
export function verifyReleaseFiles(index: MfTargetIndex, files: ReadonlyMap<string, Uint8Array>): void;
