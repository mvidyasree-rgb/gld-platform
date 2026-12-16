// Vitest runs the app's tests only. The Singapore prototype tests in scripts/sg/test use Node's built-in
// runner (node:test) and are run with `npm run test:sg`.
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "scripts/sg/**"],
  },
});
