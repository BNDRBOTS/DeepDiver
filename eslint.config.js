// ESLint flat config. TypeScript-aware, tuned to this codebase's conventions:
// correctness rules are errors; style-only preferences stay warnings.
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "artifacts/**",
      "legacy/**", // reference archive of the original codebase — not linted
      "data/**",
      "*.config.{js,ts}",
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-require-imports": "warn",
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
);
