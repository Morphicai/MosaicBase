/**
 * 只给需要 Web 标准 API 的测试用（目前是 proxy 的单元测试）。
 *
 * 这个包实际用的是 Jest 27，它的 node 环境不暴露 `Request` / `Response` / `fetch` /
 * `Headers`，而 `next/server` 的 `NextRequest` 与 `NextResponse` 要靠它们。Node 22 自己是有的，
 * 所以这里把宿主 Node 的这些全局原样转交给测试沙箱，不引入 polyfill 依赖。
 *
 * 用法：在测试文件头部写 `@jest-environment <rootDir>/jest.environment.web.cjs`。
 */
const NodeEnvironment = require("jest-environment-node");

const FORWARDED = [
    "fetch",
    "Request",
    "Response",
    "Headers",
    "FormData",
    "Blob",
    "AbortController",
    "AbortSignal",
    "ReadableStream",
    "WritableStream",
    "TransformStream",
    "TextEncoder",
    "TextDecoder",
    "URL",
    "URLSearchParams",
    "structuredClone",
];

class WebEnvironment extends NodeEnvironment {
    constructor(config, context) {
        super(config, context);
        for (const name of FORWARDED) {
            if (typeof globalThis[name] !== "undefined") this.global[name] = globalThis[name];
        }
    }
}

module.exports = WebEnvironment;
