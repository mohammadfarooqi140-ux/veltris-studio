import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ENGINE_RELEASE, RELEASE_VERSION } from "./release-identity";
import {
  PIN_TOKENS,
  pinnedAssetUrl,
  scriptInstallerName,
  stampScriptInstaller,
} from "./script-installer";

const repo = resolve(import.meta.dir, "..");
const read = (path: string) => readFileSync(resolve(repo, path), "utf8");

// Alpha.5 identity must agree everywhere it is stated: package.json is
// what the engine and MCP serverInfo report; the portable builder,
// finalizer and launcher import release-identity.ts. A drift here ships
// an archive whose health check rejects its own engine.
test("alpha.5 release identity is consistent across package and portable tools", () => {
  expect(RELEASE_VERSION).toBe("0.1.0-alpha.5");
  expect(ENGINE_RELEASE).toBe(RELEASE_VERSION);
  expect(JSON.parse(read("package.json")).version).toBe(RELEASE_VERSION);
  for (const path of [
    "tools/build-portable.ts",
    "tools/finalize-portable.ts",
    "tools/portable-first.ts",
  ]) {
    expect(read(path)).toContain("release-identity");
    expect(read(path)).not.toContain("0.1.0-alpha.3");
  }
  // CI states the candidate identity explicitly; it must match too.
  const workflow = read(".github/workflows/portable.yml");
  const stated = [...workflow.matchAll(/portable_version: "([^"]+)"/g)].map(
    (m) => m[1],
  );
  expect(stated).toEqual([RELEASE_VERSION, RELEASE_VERSION]);
});

const fixture = (target: "windows-x64" | "linux-x64") => ({
  version: RELEASE_VERSION,
  engineRelease: ENGINE_RELEASE,
  target,
  manifestSha256: "b".repeat(64),
  asset: {
    name:
      "veltris-studio-" + RELEASE_VERSION + "-" + target +
      (target === "windows-x64" ? ".zip" : ".tar.gz"),
    size: 60_000_000,
    sha256: "a".repeat(64),
  },
});

test("script installer templates carry every pin token and stamp cleanly", () => {
  for (const [target, template] of [
    ["windows-x64", "tools/install-portable.ps1"],
    ["linux-x64", "tools/install-portable.sh"],
  ] as const) {
    const source = read(template);
    for (const token of PIN_TOKENS) expect(source).toContain(token);
    const record = fixture(target);
    const stamped = stampScriptInstaller(source, record);
    for (const token of PIN_TOKENS) expect(stamped).not.toContain(token);
    expect(stamped).toContain(RELEASE_VERSION);
    expect(stamped).toContain(record.asset.sha256);
    expect(stamped).toContain(record.manifestSha256);
    expect(stamped).toContain(pinnedAssetUrl(record));
    expect(scriptInstallerName(record)).toBe(
      "veltris-install-" + RELEASE_VERSION + "-" + target +
        (target === "windows-x64" ? ".ps1" : ".sh"),
    );
    // The scripts must never instruct bypassing OS security.
    expect(stamped).not.toMatch(
      /ExecutionPolicy\s+Bypass|Set-ExecutionPolicy|Unblock-File|sudo\s|chmod\s+-R\s+777/i,
    );
  }
});

test("stamping fails closed on malformed records and templates", () => {
  const source = read("tools/install-portable.sh");
  const record = fixture("linux-x64");
  expect(() =>
    stampScriptInstaller(source, { ...record, asset: { ...record.asset, sha256: "xyz" } }),
  ).toThrow();
  expect(() =>
    stampScriptInstaller(source, { ...record, asset: { ...record.asset, size: 0 } }),
  ).toThrow();
  expect(() =>
    stampScriptInstaller(source, {
      ...record,
      asset: { ...record.asset, name: "veltris-studio-9.9.9-linux-x64.tar.gz" },
    }),
  ).toThrow();
  expect(() => stampScriptInstaller("# no tokens here", record)).toThrow();
});
