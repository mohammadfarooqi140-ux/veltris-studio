import { test, expect } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ENGINE_RELEASE, RELEASE_VERSION } from "./release-identity";

// Independent-QA regressions for the compiled (TypeScript) installer:
// Linux root refusal (parity with the script installer), stale-stage
// cleanup that must not delete a concurrent install's fresh stage, and
// the interrupted-install recovery sweep (Dots, Alpha.5 HOLD): a killed
// run's staging must not survive the recovery rerun.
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

function argvFor(args: string[], dropRoot: boolean): string[] {
  // nobody cannot traverse the checkout in some containers: copy the
  // installer beside the fixture and run it with this Bun.
  const dir = mkdtempSync(join(tmpdir(), "veltris-ts-installer-"));
  const script = join(dir, "install-portable.ts");
  copyFileSync(join(repo, "tools/install-portable.ts"), script);
  spawnSync("chmod", ["-R", "a+rwX", dir]);
  const argv = [process.execPath, "--no-env-file", "--no-install", script, ...args];
  return dropRoot
    ? ["setpriv", "--reuid=nobody", "--regid=nogroup", "--clear-groups",
       "env", "HOME=/tmp", ...argv]
    : argv;
}

function runInstaller(args: string[], dropRoot: boolean) {
  const argv = argvFor(args, dropRoot);
  const result = spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8" });
  const line = result.stdout.trim().split("\n").at(-1) ?? "";
  return { status: result.status, stderr: result.stderr, json: JSON.parse(line) };
}

const stageNames = (installRoot: string) =>
  readdirSync(join(installRoot, "versions")).filter(
    (n) => n.startsWith(".veltris-stage-"));

// A real installable fixture (same shape as install-portable-sh.test.ts)
// whose launcher parks in the health check while VELTRIS_FIXTURE_SLEEP
// is set, so a test can kill the installer mid-install.
function installableFixture(root: string) {
  const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  const payload = join(root, "payload");
  mkdirSync(join(payload, "runtime"), { recursive: true });
  mkdirSync(join(payload, "bin"), { recursive: true });
  writeFileSync(join(payload, "veltris"), [
    "#!/bin/sh",
    'if [ "$1" = version ]; then',
    '  if [ -n "${VELTRIS_FIXTURE_SLEEP:-}" ]; then sleep 60; fi',
    `  echo '{"ok":true,"version":"${ENGINE_RELEASE}","native":{"reachable":true}}'`,
    "  exit 0",
    "fi",
    "exit 1",
    "",
  ].join("\n"));
  const elf = existsSync("/bin/true") ? "/bin/true" : "/usr/bin/true";
  copyFileSync(elf, join(payload, "runtime/bun"));
  copyFileSync(elf, join(payload, "bin/veltris-core"));
  writeFileSync(join(payload, "LICENSE"), "fixture\n");
  const files = ["LICENSE", "bin/veltris-core", "runtime/bun", "veltris"].map(
    (path) => {
      const bytes = readFileSync(join(payload, path));
      return { path, size: bytes.length, sha256: sha(bytes) };
    },
  );
  const manifest = Buffer.from(JSON.stringify(
    { schema: 1, files, executable: ["bin/veltris-core", "runtime/bun", "veltris"] },
    null, 2) + "\n");
  writeFileSync(join(payload, "release-files.json"), manifest);
  const assetName = `veltris-studio-${RELEASE_VERSION}-linux-x64.tar.gz`;
  const archive = join(root, assetName);
  const tar = spawnSync("tar",
    ["--sort=name", "--owner=0", "--group=0", "--numeric-owner", "--mtime=@0",
     "-czf", archive, "-C", payload, ...readdirSync(payload).sort()],
    { encoding: "utf8" });
  if (tar.status !== 0) throw Error("fixture tar failed: " + tar.stderr);
  const archiveBytes = readFileSync(archive);
  const recordPath = join(root, "record.json");
  writeFileSync(recordPath, JSON.stringify({
    schema: 1, product: "veltris-studio", version: RELEASE_VERSION,
    engineRelease: ENGINE_RELEASE, target: "linux-x64", launcher: "veltris",
    runtime: "runtime/bun", nativeWorker: "bin/veltris-core",
    manifestSha256: sha(manifest),
    asset: { name: assetName, size: archiveBytes.length, sha256: sha(archiveBytes) },
  }, null, 2) + "\n");
  spawnSync("chmod", ["-R", "a+rwX", root]);
  return { archive, recordPath };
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
    // Fresh staging from every route's name shape whose owner is dead:
    // the recovery sweep removes it immediately, archive included --
    // this is the interrupted-install leftover (Dots, Alpha.5 HOLD).
    const deadOwner = join(versions, ".veltris-stage-deadbeef");
    const deadPs = join(versions, ".veltris-stage-" + "a".repeat(32));
    // Fresh staging whose owner is alive: a concurrent install.
    const liveOwner = join(versions, ".veltris-stage-live1234");
    const keep = join(versions, "keep-existing");
    for (const dir of [fresh, stale, deadOwner, deadPs, liveOwner, keep]) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(join(fresh, "marker"), "concurrent install\n");
    writeFileSync(join(keep, "keep.txt"), "existing install\n");
    const deadPid = spawnSync(process.execPath, ["-e", ""]).pid!;
    for (const dir of [deadOwner, deadPs]) {
      writeFileSync(join(dir, ".veltris-owner"), deadPid + "\n");
      writeFileSync(join(dir, "asset.tar.gz"), "interrupted download\n");
    }
    writeFileSync(join(liveOwner, ".veltris-owner"), process.pid + "\n");
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(stale, old, old);
    spawnSync("chmod", ["-R", "a+rwX", root]);
    // The sweep only touches staging owned by the installer's user
    // (a real leftover is); hand the planted tree to nobody to match
    // the dropped-root installer process.
    if (asRoot) spawnSync("chown", ["-R", "nobody:nogroup", root]);
    // Acquisition will fail (no archive, no URL) -- after destination
    // setup, which is where stale-stage cleanup runs.
    const out = runInstaller(
      ["--record", recordFixture(root), "--install-root", join(root, "install"),
       "--skip-first"], asRoot);
    expect(out.status).not.toBe(0);
    expect(existsSync(join(fresh, "marker"))).toBe(true);
    expect(existsSync(join(liveOwner, ".veltris-owner"))).toBe(true);
    expect(readFileSync(join(keep, "keep.txt"), "utf8")).toBe("existing install\n");
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(deadOwner)).toBe(false);
    expect(existsSync(deadPs)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Regression (Dots, Alpha.5 HOLD): kill the standalone installer
// mid-install (archive staged and extracted, health check parked),
// then rerun: recovery must succeed and leave zero staging files,
// with pre-existing installs untouched. SIGINT must clean its own
// staging immediately.
test.skipIf(!linuxOnly)(
  "interrupted standalone install (SIGKILL/SIGINT) then recovery leaves zero staging",
  async () => {
    for (const signal of ["SIGKILL", "SIGINT"] as const) {
      const root = mkdtempSync(join(tmpdir(), "veltris-ts-interrupt-"));
      try {
        const { archive, recordPath } = installableFixture(root);
        const installRoot = join(root, "install");
        const keep = join(installRoot, "versions", "keep-existing");
        mkdirSync(keep, { recursive: true });
        writeFileSync(join(keep, "keep.txt"), "existing install\n");
        spawnSync("chmod", ["-R", "a+rwX", root]);

        const args = ["--record", recordPath, "--archive", archive,
          "--install-root", installRoot, "--skip-first"];
        const argv = argvFor(args, asRoot);
        // detached spawn makes libuv set SIGINT/SIGQUIT to ignored in
        // the child, inherited by the fixture sleep -- the installer
        // would clean staging then hang in its health check until the
        // sleep ended. A real terminal delivers SIGINT with default
        // dispositions, so reset them in a wrapper before exec.
        const wrapped = ["python3", "-c",
          "import os,signal,sys;" +
          "signal.signal(signal.SIGINT,signal.SIG_DFL);" +
          "signal.signal(signal.SIGQUIT,signal.SIG_DFL);" +
          "os.execvp(sys.argv[1],sys.argv[1:])", ...argv];
        const child = spawn(wrapped[0]!, wrapped.slice(1), {
          detached: true, // own process group, like a terminal Ctrl-C
          env: { ...process.env, VELTRIS_FIXTURE_SLEEP: "1" },
          stdio: ["ignore", "pipe", "pipe"],
        });
        const exited = new Promise<{ code: number | null; signal: string | null }>(
          (resolveExit) => child.on("exit", (code, sig) => resolveExit({ code, signal: sig })));
        let staged = false;
        for (let i = 0; i < 200 && !staged; i++) {
          staged = stageNames(installRoot).some((name) =>
            existsSync(join(installRoot, "versions", name, "asset.tar.gz")) &&
            existsSync(join(installRoot, "versions", name, "payload")));
          if (!staged) await Bun.sleep(50);
        }
        expect(staged).toBe(true);
        await Bun.sleep(300); // health check parked in the fixture sleep
        process.kill(-child.pid!, signal);
        const exit = await Promise.race([
          exited,
          Bun.sleep(15_000).then(() => {
            process.kill(-child.pid!, "SIGKILL");
            throw Error("installer did not exit after " + signal);
          }),
        ]);
        if (signal === "SIGKILL") {
          expect(exit.signal).toBe("SIGKILL");
          expect(stageNames(installRoot).length).toBe(1);
        } else {
          expect(exit.code).toBe(130);
          expect(stageNames(installRoot)).toEqual([]);
        }

        const recovery = runInstaller(args, asRoot);
        expect(recovery.status).toBe(0);
        expect(recovery.json.ok).toBe(true);
        expect(recovery.json.reused).toBe(false);
        expect(stageNames(installRoot)).toEqual([]);
        expect(readFileSync(join(keep, "keep.txt"), "utf8"))
          .toBe("existing install\n");
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  },
  30_000,
);
