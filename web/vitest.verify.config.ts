import { defineConfig } from "vitest/config";

/** `npm run verify:data`: kept out of the gate, which is offline and reads only the fixture. */
export default defineConfig({ test: { include: ["verify/**/*.verify.ts"], testTimeout: 120_000 } });
