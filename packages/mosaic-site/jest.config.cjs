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
  },
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json"],
};
