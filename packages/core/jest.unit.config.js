// Jest 27 doesn't resolve optional native addon exports; Node resolves the installed platform.
const { createRequire } = require("node:module");
const { readFileSync } = require("node:fs");
const { resolve, dirname } = require("node:path");
const sharpEntry = require.resolve("sharp");
const sharpRequire = createRequire(sharpEntry);
const sharpPackage = JSON.parse(readFileSync(resolve(dirname(sharpEntry), "../package.json"), "utf8"));
const sharpNativeModules = {};
const sdkRequire = createRequire(require.resolve("@modelcontextprotocol/sdk/package.json"));
const honoNodeServer = sdkRequire.resolve("@hono/node-server");
const honoWebSocket = sdkRequire.resolve("hono/ws");
for (const name of Object.keys(sharpPackage.optionalDependencies || {})) {
    if (!name.startsWith("@img/sharp-") || name.startsWith("@img/sharp-libvips-")) continue;
    try { sharpNativeModules["^" + name + "/sharp\\.node$"] = sharpRequire.resolve(name + "/sharp.node"); }
    catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }
}
module.exports = {
    moduleFileExtensions: ["js", "json", "ts"],
    rootDir: "src",
    transform: {
        "^.+\\.ts$": "ts-jest",
        // 只给「需要转译的纯 ESM 依赖」（见 transformIgnorePatterns）用：把 import/export 转成 CJS。
        // 不用 ts-jest + allowJs：那会把 JS 文件拉进 TS 程序，与测试里同名的全局变量冲突，
        // 连带让 client-auth 的 9 个原本能跑的套件编译失败。
        "^.+\\.js$": ["babel-jest", { babelrc: false, configFile: false, plugins: ["@babel/plugin-transform-export-namespace-from", "@babel/plugin-transform-modules-commonjs"] }],
    },
    collectCoverageFrom: ["**/*.(t|j)s"],
    coverageDirectory: "../coverage",
    testEnvironment: "node",
    setupFiles: ["<rootDir>/../jest.setup.cjs"],
    moduleNameMapper: {
        "^@mosaic-base/content-engine/server$": "<rootDir>/../node_modules/@mosaic-base/content-engine/dist/server.js",
        "^@mosaic-base/app-runtime/protocol$": "<rootDir>/../../app-runtime/protocol.cjs",
        ...sharpNativeModules,
        // Jest 27 cannot resolve this package's exports-only CJS entry points.
        "^altcha-lib$": "<rootDir>/../node_modules/altcha-lib/dist/cjs/v2/index.js",
        "^altcha-lib/algorithms/pbkdf2$": "<rootDir>/../node_modules/altcha-lib/dist/cjs/v2/algorithms/pbkdf2.js",
        "^@modelcontextprotocol/sdk/server/index\\.js$": "<rootDir>/../node_modules/@modelcontextprotocol/sdk/dist/cjs/server/index.js",
        "^@modelcontextprotocol/sdk/server/streamableHttp\\.js$": "<rootDir>/../node_modules/@modelcontextprotocol/sdk/dist/cjs/server/streamableHttp.js",
        "^@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth\\.js$": "<rootDir>/../node_modules/@modelcontextprotocol/sdk/dist/cjs/server/auth/middleware/bearerAuth.js",
        "^@modelcontextprotocol/sdk/server/auth/errors\\.js$": "<rootDir>/../node_modules/@modelcontextprotocol/sdk/dist/cjs/server/auth/errors.js",
        "^@modelcontextprotocol/sdk/types\\.js$": "<rootDir>/../node_modules/@modelcontextprotocol/sdk/dist/cjs/types.js",
        "^@hono/node-server$": honoNodeServer,
        "^hono/ws$": honoWebSocket,
        "^@/(.*)$": "<rootDir>/$1",
        // fast-check@4.x 是纯 ESM 包（package.json `main` 指向 ESM 入口，`exports`
        // 只暴露 CJS 子路径给 `require` 条件），Jest 27 的默认解析器不支持
        // `exports` 条件映射，会解析到 ESM 入口导致 "Cannot use import statement
        // outside a module"。直接映射到物理 CJS 产物文件绕开这个解析问题——同一份
        // fast-check 版本在 packages/database-config 等其它 workspace 包里用
        // `node:test`（原生支持 package.json exports）消费，不受此问题影响，
        // 只有 Jest 环境需要这条 moduleNameMapper。
        "^fast-check$": "<rootDir>/../node_modules/fast-check/lib/cjs/fast-check.js",
        // fast-check 的 CJS 产物内部又用 exports 子路径 require `pure-rand`
        // 的具体模块（如 `pure-rand/generator/congruential32`），同样的 Jest 27
        // exports 解析限制在这里再次出现，同样直接映射到物理文件路径绕开
        // （`packages/core/node_modules/pure-rand` 未生成，pnpm 只在
        // workspace 根 `node_modules/pure-rand` 建了到 `.pnpm` 仓库的符号链接，
        // 所以这里用相对路径回退三层到 workspace 根）。
        "^pure-rand/(.*)$": "<rootDir>/../../../node_modules/pure-rand/lib/$1.js",
        // 同样的 Jest 27 `exports` 子路径解析限制：`@sentry/nestjs/setup` 只在
        // package.json `exports` 里声明了 `"./setup"` 子路径映射，Jest 27 的
        // 默认解析器不认这个字段，会直接报 "Cannot find module"。这个子路径只在
        // `app.module.ts`（`SetupModule` 引入的 `AppModule` 全量依赖树）里被
        // import 一次（`SentryModule.forRoot()`），只有本文件（起完整 AppModule
        // 的 setup.sqlite-integration.spec.ts）会触发这条解析路径，直接映射到
        // 物理 CJS 产物文件绕开。
        // htmlparser2@12 / dom-serializer@3 用 `entities/decode`、`entities/escape` 子路径，同样的 `exports`
        // 解析限制，同样直接映射到物理文件（entities@8 的 dist 是 ESM，由上面的 transformIgnorePatterns 转译）。
        "^entities/decode$": "<rootDir>/../../../node_modules/.pnpm/entities@8.1.0/node_modules/entities/dist/decode.js",
        "^entities/escape$": "<rootDir>/../../../node_modules/.pnpm/entities@8.1.0/node_modules/entities/dist/escape.js",
        "^@sentry/nestjs/setup$": "<rootDir>/../../../node_modules/@sentry/nestjs/build/cjs/setup.js",
    },
    // sanitize-html@2.18 依赖的 htmlparser2@12（及它的 domhandler/domutils/dom-serializer/
    // domelementtype/entities 新主版本）是纯 ESM 包、没有 CJS 产物，Jest 27 直接 require 会报
    // "Cannot use import statement outside a module"。生产环境 Node 22 能 require ESM，所以应用
    // 本身没问题——只有 Jest 受影响，而且曾让依赖 content-safety 的文章/站点集成套件整批无法加载。
    // 让 babel-jest 把这几个包转译成 CJS，其余 node_modules 照旧不转译。pnpm 路径里有两层 node_modules，所以用「排除这几个包」的反向写法。
    transformIgnorePatterns: [
        "^(?!.*/node_modules/\\.pnpm/(htmlparser2|domhandler|domutils|dom-serializer|domelementtype|entities|oidc-provider|jose)@).*/node_modules/",
    ],
    testTimeout: 10000,
    // partner/points-engine/external-task 三个业务模块已整体迁到独立的
    // partner-service(openspec/changes/extract-partner-service),这批曾经
    // 屏蔽的存量失败测试(测试引用实现里从未存在的 JoinMode/旧签名)随源码
    // 一起搬走,在新服务里逐个诊断修复(见该 change 的 Group 7),不再在这里
    // 屏蔽——mosaic-core 这边已经没有对应源码了
    testPathIgnorePatterns: ["/node_modules/"],
    // 显式白名单而非全量匹配:src 下还有一批引用旧实现的存量 spec,全量跑会红一片。
    // 新增模块的测试必须往这里加一行,否则写了也不会被执行——
    // 这也是为什么 test/ 目录里过期的表名长期没被发现
    testMatch: [
        "**/shared/utils/sensitive-string.spec.ts",
        "**/article/content-command.sqlite.spec.ts",
        "**/oss/storage-runtime.spec.ts",
        "**/oss/storage-configuration.spec.ts",
        "**/oss/storage-cas-mysql.spec.ts",
        "**/oss/storage-operation.spec.ts",
        "**/oss/storage-reference.spec.ts",
        "**/oss/s3-storage.service.spec.ts",
        "**/oss/aliyun-oss.service.spec.ts",
        "**/oss/chunk-upload.service.spec.ts",
        "**/oss/utils/jpeg-thumbnail.spec.ts",
        "**/shared/libs/mail-runtime.spec.ts",
        "**/oss/oss-find-list.sqlite.spec.ts",
        "**/article/article-admin-list.sqlite.spec.ts",
        "**/migrations/__tests__/site-config-slim.migration.spec.ts",
        "**/migrations/__tests__/service-registry-page-entries.migration.spec.ts",
        "**/migrations/__tests__/admin-auth-identity.migration.spec.ts",
        "**/article/article-keyword-search.sqlite.spec.ts",
        "**/article/**/*.spec.ts",
        "**/category/**/*.spec.ts",
        "**/article-version/**/*.spec.ts",
        "**/game-management/**/*.spec.ts",
        "**/guards/**/*.spec.ts",
        "**/form/**/*.spec.ts",
        "**/auth/**/*.spec.ts",
        "**/i18n/**/*.spec.ts",
        "**/managed-content/**/*.spec.ts",
        "**/federation/**/*.spec.ts",
        "**/dictionary/**/*.spec.ts",
        "**/service-ops/**/*.spec.ts",
        "**/gateway/**/*.spec.ts",
        "**/log4js/**/*.spec.ts",
        "**/environment/**/*.spec.ts",
        "**/cache/**/*.spec.ts",
        "**/client-auth/**/*.spec.ts",
        "**/migrations/**/*.spec.ts",
        "**/business/client-user/**/*.spec.ts",
        "**/user-profile-query/**/*.spec.ts",
        "**/deploy-webhook/**/*.spec.ts",
        "**/secrets/**/*.spec.ts",
        "**/messaging/**/*.spec.ts",
        "**/deploy/**/*.spec.ts",
        "**/role/__tests__/*.spec.ts",
        "**/database-backup/**/*.spec.ts",
        "**/user/__tests__/*.spec.ts",
        "**/role/__tests__/*.spec.ts",
        "**/shared/database/installation-state.property.spec.ts",
        "**/shared/database/seed-runner.property.spec.ts",
        "**/shared/database/seed-definitions.spec.ts",
        "**/shared/database/auth-bootstrap-seed.spec.ts",
        "**/setup/__tests__/*.spec.ts",
        "**/oauth/**/*.spec.ts",
        "**/mcp/**/*.spec.ts",
        "**/setup/setup.sqlite-integration.spec.ts",
        "**/site/site-configuration.sqlite.spec.ts",
        "**/site/public-locale.spec.ts",
        "**/site/site-contract.spec.ts",
        "**/site/site.sqlite-integration.spec.ts",
        "**/workbench/**/*.spec.ts",
    ],
};
