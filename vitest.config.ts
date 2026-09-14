import { defineConfig } from "vitest/config";
import { readFileSync, existsSync } from "node:fs";

// Load .env for tests (DATABASE_URL etc.) — no dotenv dep.
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "lib/**/*.test.ts"],
    passWithNoTests: true,
    testTimeout: 60_000,
  },
});
