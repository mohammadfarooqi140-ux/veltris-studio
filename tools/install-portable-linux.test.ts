import { test, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync,
  utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ENGINE_RELEASE, RELEASE_VERSION } from "./release-identity";

// Independent-QA regressions for the compiled (TypeScript) installer:
// Linux root refusal (parity with the script installer) and stale-stage
// cleanup that must not delete a concurrent install's fresh stage.
const repo = resolve(import.meta.dir, "..");
const linuxOnly = process.platform === "linux" && process.arch === "x64";
const asRoot = typeof process.getuid === "function" && process.getuid() === 0;

function recordFixture(root: string): string {
  const record = {
    schema: 1, product: "veltris-studio", version: RELEASE_VERSION,
    engineRelease: ENGINE_RELEASE, target: "linux-x64", launcher: "veltris",
    runtime: "runtime/bun", nativeWorker: "bin/veltris-core",
    manifestSha256: "b".repeat(64),
    asset: {
      name: `veltris-studio-${RELEASE_VERSION}-linux-x64.tar.gz`,
      size: 1234, sha256: "a".repeat(64),
    },
  };
  const path = join(root, "record.json");
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n");
  chmodSync(path, 0o644); // nobody must read it when dropping root
  return path;
}

function runInstaller(args: string[], dropRoot: boolean) {
  // nobody cannot traverse the checkout in some containers: copy the
  // installer beside the fixture and run it with this Bun.
  const dir = mkdtempSync(join(tmpdir(), "veltris-ts-installer-"));
  const script = join(dir, "install-portable.ts");
  copyFileSync(join(repo, "tools/install-portable.ts"), script);
  spawnSync("chmod", ["-R", "a+rwX", dir]);
  const argv = [process.execPath, "--no-env-file", "--no-install", script, ...args];
  const result = dropRoot
    ? spawnSync("setpriv",
        ["--reuid=nobody", "--regid=nogroup", "--clear-groups",
         "env", "HOME=/tmp", ...argv],
        { encoding: "utf8" })
    : spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8" });
  const line = result.stdout.trim().split("\n").at(-1) ?? "";
  return { status: result.status, stderr: result.stderr, json: JSON.parse(line) };
}

test.skipIf(!linuxOnly || !asRoot)("compiled installer refuses root on Linux", () => {
  const root = mkdtempSync(join(tmpdir(), "veltris-ts-root-"));
  try {
    const out = runInstaller(
      ["--record", recordFixture(root), "--install-root", join(root, "install"),
       "--skip-first"], false);
    expect(out.status).not.toBe(0);
    expect(out.json.ok).toBe(false);
    expect(out.json.message).toContain("Do not run the Veltris installer as root");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test.skipIf(!linuxOnly)("stale-stage cleanup spares fresh stages, removes old ones", () => {
  const root = mkdtempSync(join(tmpdir(), "veltris-ts-stage-"));
  try {
    spawnSync("chmod", ["-R", "a+rwX", root]);
    const versions = join(root, "install", "versions");
    const fresh = join(versions, ".veltris-stage-AbC123");
    const stale = join(versions, ".veltris-stage-XyZ789");
    mkdirSync(fresh, { recursive: true });
    mkdirSync(stale, { recursive: true });
    writeFileSync(join(fresh, "marker"), "concurrent install\n");
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(stale, old, old);
    spawnSync("chmod", ["-R", "a+rwX", root]);
    // Acquisition will fail (no archive, no URL) -- after destination
    // setup, which is where stale-stage cleanup runs.
    const out = runInstaller(
      ["--record", recordFixture(root), "--install-root", join(root, "install"),
       "--skip-first"], asRoot);
    expect(out.status).not.toBe(0);
    expect(existsSync(join(fresh, "marker"))).toBe(true);
    expect(existsSync(stale)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
