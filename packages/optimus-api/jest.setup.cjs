// Jest 27's sandbox predates these Node 22 globals. Use the real native APIs;
// cryptographic challenges must execute exactly as they do in production.
const { webcrypto } = require('node:crypto');
const { TextEncoder, TextDecoder } = require('node:util');
Object.assign(globalThis, { crypto: webcrypto, TextEncoder, TextDecoder });
