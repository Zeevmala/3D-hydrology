/**
 * Contract test: reads the fixture the Python pipeline wrote (`hydro3d fixture`) with the
 * TypeScript decoders and checks every invariant of the data contract again
 * (docs/designs/3d-hydrology.md). The gate writes the fixture before `npm run check`.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { describeContract } from "./helpers/contract.ts";

const FIXTURE = fileURLToPath(new URL("../public/fixture/", import.meta.url));
const present = existsSync(`${FIXTURE}manifest.json`);
const inCi = Boolean(process.env.CI);

if (!present && !inCi) {
  console.warn(`contract test skipped: ${FIXTURE} is missing. Write it with: cd pipeline && uv run hydro3d fixture --out ../web/public/fixture`);
}

describe.runIf(!present && inCi)("pipeline fixture (missing)", () => {
  it("is written by the gate before the web tests run", () => {
    expect.fail(`${FIXTURE}manifest.json is missing and CI is set. The gate writes it first: cd pipeline && uv run hydro3d fixture --out ../web/public/fixture`);
  });
});

describeContract("pipeline fixture against the data contract", FIXTURE, true, present);
