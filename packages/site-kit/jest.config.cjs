module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/*.test.ts", "<rootDir>/src/**/*.test.tsx"],
  transform: {
    "^.+\\.(t|j)sx?$": ["ts-jest", { tsconfig: { module: "commonjs", moduleResolution: "node", jsx: "react-jsx" } }],
  },
  moduleNameMapper: {
    "^axios$": require.resolve("axios"),
    "^@harness-fe/react-jsx/jsx-runtime$": "react/jsx-runtime",
    "^@harness-fe/react-jsx/jsx-dev-runtime$": "react/jsx-dev-runtime",
  },
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json"],
};
