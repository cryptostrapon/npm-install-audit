// Minimal lint for the scanner's own code. CI installs ESLint without saving
// it, so the published package stays zero-dependency.
import js from "@eslint/js";
import globals from "globals";

export default [
  {
    // The demo is a deliberately suspicious take-home project, not our code.
    ignores: ["examples/**", "node_modules/**"],
  },
  js.configs.recommended,
  {
    files: ["**/*.js", "**/*.cjs"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: { ...globals.node },
    },
    rules: {
      // Match the existing style instead of rewriting working code:
      // `catch {}` and unused catch bindings are deliberate, and escaped
      // slashes in regexes are kept for readability.
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-unused-vars": ["error", { caughtErrors: "none" }],
      "no-useless-escape": "off",
      // Output sanitising strips control characters on purpose (terminal
      // escape injection), so control characters in regexes are expected.
      "no-control-regex": "off",
    },
  },
  {
    files: ["**/*.mjs"],
    languageOptions: { ecmaVersion: 2022, sourceType: "module" },
  },
];


































