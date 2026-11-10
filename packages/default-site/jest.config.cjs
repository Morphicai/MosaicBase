module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/*.test.ts", "<rootDir>/src/**/*.test.tsx", "<rootDir>/src/**/*.spec.ts", "<rootDir>/src/**/*.spec.tsx"],
  transform: {
    "^.+\\.(t|j)sx?$": ["ts-jest", { tsconfig: { module: "commonjs", moduleResolution: "node", jsx: "react-jsx" } }],
  },
  moduleNameMapper: {
    "^axios$": require.resolve("axios"),
    "^@/(.*)$": "<rootDir>/src/$1",
    "^@harness-fe/react-jsx/jsx-runtime$": "react/jsx-runtime",
    "^@harness-fe/react-jsx/jsx-dev-runtime$": "react/jsx-dev-runtime",
    // jest 27 不解析 package.json exports 子路径,直指 site-kit 构建产物;
    // site-kit dist 内部对 shell/bootstrap 的子路径导入同样需要映射
    // (旧 dist 未含该链路,重建后暴露——见 split-c-end-business 4.2 记录)。
    "^@mosaic-base/shell/bootstrap$": "<rootDir>/../shell/dist/bootstrap.js",
    "^@module-federation/enhanced/runtime$": "<rootDir>/src/__tests__/mf-runtime.stub.cjs",
    "^@mosaic-base/site-kit/server$": "<rootDir>/../site-kit/dist/server.js",
    "^@mosaic-base/site-kit/browser$": "<rootDir>/../site-kit/dist/browser.js",
    "^@mosaic-base/site-kit/ui$": "<rootDir>/../site-kit/dist/ui.js",
    "^@mosaic-base/site-kit$": "<rootDir>/../site-kit/dist/index.js",
  },
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json"],
};
