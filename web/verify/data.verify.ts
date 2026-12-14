/**
 * `npm run verify:data`: the data contract checks on the real build in `public/data`
 * (or the directory in HYDRO3D_DATA_DIR). Fails when the data is missing or synthetic.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { describeContract } from "../tests/helpers/contract.ts";

const override = process.env.HYDRO3D_DATA_DIR;
const DATA = override ? `${resolve(override)}/` : fileURLToPath(new URL("../public/data/", import.meta.url));
const present = existsSync(`${DATA}manifest.json`);

describe("real data", () => {
  it("is present", () => {
    expect(present, `${DATA}manifest.json is missing. Write it with: cd pipeline && uv run hydro3d build --out ../web/public/data`).toBe(true);
  });
});

describeContract(`real data in ${DATA} against the data contract`, DATA, false, present);
