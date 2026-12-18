import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// eslint-config-next 16 ships native flat configs (the FlatCompat wrapper no longer loads them).
const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // New React Compiler rules switched on by eslint-config-next 16. Existing code predates them
    // (36 findings at the upgrade, MISS-0221): warn until the components are refactored.
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/refs": "warn",
    },
  },
  globalIgnores(["node_modules/**", ".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;
