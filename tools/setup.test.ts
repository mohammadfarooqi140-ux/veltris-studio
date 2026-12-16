import { expect, test } from "bun:test";
import { buildSteps, checkVersion, options, prerequisites } from "./setup";
import pkg from "../package.json" with { type: "json" };

const file = (path: string) => !path.startsWith(".build/");
test("setup refuses unsupported options and conflicting modes", () => {
  expect(() => options(["--force"])).toThrow("Unknown option");
  expect(() => options(["--check", "--verify-only"])).toThrow("Choose");
});
test("preflight detects missing source, tools, and a legacy worker, without building", () => {
  const opts = options(["--check"]);
  expect(prerequisites(opts, file, () => true)).toEqual([]);
  expect(prerequisites(opts, p => p !== "bun.lock", () => false).join(" ")).toMatch(/cargo.*rustc.*bun.lock.*shadows/);
  expect(prerequisites(options(["--verify-only"]), file, () => false)).toEqual([]);
  expect(prerequisites(options(["--verify-only", "--with-ray"]), p => file(p) && !p.includes("veltris-ray"), () => true)).toHaveLength(1);
});
test("build steps pin lockfiles, suppress Bun lifecycle hooks and cover all requested backends", () => {
  expect(buildSteps(options([])).ray).toBeUndefined();
  const steps = buildSteps(options(["--offline", "--with-ray"]));
  expect(steps.install).toEqual(["--no-env-file", "install", "--offline", "--frozen-lockfile", "--ignore-scripts"]);
  for (const step of [steps.core, steps.ray!]) {
    expect(step).toContain("--locked");
    expect(step).toContain("--offline");
    expect(step).toContain("--release");
  }
});
test("release verification rejects mismatched versions or workers", () => {
  const result = { release: pkg.version, tag: "v" + pkg.version, protocol: "veltris.headless/1", project: 6,
    native: { engine: "veltris-core", schema_version: 1 } };
  expect(checkVersion(JSON.stringify({ ok: true, result }))).toEqual(result);
  for (const replacement of [{ project: 7 }, { release: "broken" }, { native: {} }])
    expect(() => checkVersion(JSON.stringify({ ok: true, result: { ...result, ...replacement } }))).toThrow("Unexpected");
});
