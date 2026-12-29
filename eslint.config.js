import js from "@eslint/js";
import ts from "typescript-eslint";

export default ts.config(
  { ignores: ["dist", "dist-web", "node_modules", "bench/data", "coverage"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { rules: { "@typescript-eslint/no-non-null-assertion": "off", eqeqeq: "error", "no-constant-condition": "off" } },
  { files: ["**/*.mjs"], languageOptions: { globals: { console: "readonly", process: "readonly", URL: "readonly", Buffer: "readonly", fetch: "readonly", performance: "readonly", setTimeout: "readonly", document: "readonly", window: "readonly", getComputedStyle: "readonly", innerWidth: "readonly", localStorage: "readonly" } } },
);
