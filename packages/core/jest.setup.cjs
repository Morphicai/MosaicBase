// Jest 27's sandbox predates these Node 22 globals. Use the real native APIs;
// cryptographic challenges must execute exactly as they do in production.
const { webcrypto } = require('node:crypto');
const { TextEncoder, TextDecoder } = require('node:util');
const vm = require('node:vm');
const { ConfigModule } = require('@nestjs/config');
const originalForRoot = ConfigModule.forRoot;
ConfigModule.forRoot = function(options) {
    return originalForRoot.call(this, { ...options, ignoreEnvFile: true });
};
Object.assign(globalThis, {
    crypto: webcrypto, TextEncoder, TextDecoder,
    fetch: vm.runInThisContext('fetch'),
    Headers: vm.runInThisContext('Headers'),
    Request: vm.runInThisContext('Request'),
    Response: vm.runInThisContext('Response'),
    AbortController: vm.runInThisContext('AbortController'),
    AbortSignal: vm.runInThisContext('AbortSignal'),
    ReadableStream: vm.runInThisContext('ReadableStream'),
    WritableStream: vm.runInThisContext('WritableStream'),
    TransformStream: vm.runInThisContext('TransformStream'),
    Blob: vm.runInThisContext('Blob'),
    FormData: vm.runInThisContext('FormData'),
    structuredClone: vm.runInThisContext('structuredClone'),
});
