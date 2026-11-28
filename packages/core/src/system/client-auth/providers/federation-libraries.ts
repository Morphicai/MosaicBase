// Node >=22.12 loads these ESM libraries natively from the CommonJS API.
// Its builtin-module API preserves Node's loader under the existing Jest 27 VM,
// while keeping modern upstream declarations outside the TypeScript 4.x build.
const nativeModule = (process as any).getBuiltinModule("node:module") as typeof import("module");
const load = nativeModule.createRequire(__filename);
export function joseLibrary(): any { return load("jose"); }
export function oidcLibrary(): any { return load("openid-client"); }
export function oauthLibrary(): any { return load("oauth4webapi"); }
