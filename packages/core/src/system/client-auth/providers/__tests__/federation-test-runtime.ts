// Jest 27's VM predates the Node Web globals. Use the actual runtime classes;
// cryptography, protocol libraries and HTTP remain real in these fixtures.
const runtime = (process as any).getBuiltinModule("node:vm").runInThisContext("({ Headers, Response, Request })");
Object.assign(globalThis, runtime);
