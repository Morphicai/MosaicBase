module.exports = {
    moduleFileExtensions: ["js", "json", "ts"],
    rootDir: "src",
    transform: {
        "^.+\\.(t|j)s$": "ts-jest",
    },
    collectCoverageFrom: ["**/*.(t|j)s"],
    coverageDirectory: "../coverage",
    testEnvironment: "node",
    moduleNameMapper: {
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
        // （`packages/optimus-api/node_modules/pure-rand` 未生成，pnpm 只在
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
        "^@sentry/nestjs/setup$": "<rootDir>/../../../node_modules/@sentry/nestjs/build/cjs/setup.js",
    },
    testTimeout: 10000,
    // partner/points-engine/external-task 三个业务模块已整体迁到独立的
    // partner-service(openspec/changes/extract-partner-service),这批曾经
    // 屏蔽的存量失败测试(测试引用实现里从未存在的 JoinMode/旧签名)随源码
    // 一起搬走,在新服务里逐个诊断修复(见该 change 的 Group 7),不再在这里
    // 屏蔽——optimus-api 这边已经没有对应源码了
    testPathIgnorePatterns: ["/node_modules/"],
    // 显式白名单而非全量匹配:src 下还有一批引用旧实现的存量 spec,全量跑会红一片。
    // 新增模块的测试必须往这里加一行,否则写了也不会被执行——
    // 这也是为什么 test/ 目录里过期的表名长期没被发现
    testMatch: [
        "**/utils/storage-path.utils.spec.ts",
        "**/utils/url-signing.utils.spec.ts",
        "**/oss/oss-find-list.sqlite.spec.ts",
        "**/article/**/*.spec.ts",
        "**/category/**/*.spec.ts",
        "**/article-version/**/*.spec.ts",
        "**/game-management/**/*.spec.ts",
        "**/guards/**/*.spec.ts",
        "**/form/**/*.spec.ts",
        "**/auth/**/*.spec.ts",
        "**/i18n/**/*.spec.ts",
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
        "**/database-backup/**/*.spec.ts",
        "**/user/__tests__/*.spec.ts",
        "**/role/__tests__/*.spec.ts",
        "**/shared/database/installation-state.property.spec.ts",
        "**/shared/database/seed-runner.property.spec.ts",
        "**/shared/database/seed-definitions.spec.ts",
        "**/shared/database/auth-bootstrap-seed.spec.ts",
        "**/setup/__tests__/*.spec.ts",
        "**/setup/setup.sqlite-integration.spec.ts",
        "**/site/site-contract.spec.ts",
        "**/site/site.sqlite-integration.spec.ts",
    ],
};
