import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

// Business rules are tested as pure functions, so the plain Node environment is
// enough (no browser, no database). See docs/PLAN.md section 12, task T0.
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "prisma/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});
