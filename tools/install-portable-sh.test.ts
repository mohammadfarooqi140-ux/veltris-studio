import { test, expect } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ENGINE_RELEASE, RELEASE_VERSION } from "./release-identity";
import { stampScriptInstaller } from "./script-installer";

// End-to-end fixture for the Linux script installer: a fake portable
// payload (shell launcher + ELF stand-ins) packaged exactly like the real
// archive, then installed through the script. Covers the stamped-pin
// route, the maintainer record route, reuse, and fail-closed tampering.
const repo = resolve(import.meta.dir, "..");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const linuxOnly = process.platform === "linux" && process.arch === "x64";

function fixture(extraFile = false, symlinkEntry = false) {
  const root = mkdtempSync(join(tmpdir(), "veltris-script-installer-"));
  const payload = join(root, "payload");
  mkdirSync(join(payload, "runtime"), { recursive: true });
  mkdirSync(join(payload, "bin"), { recursive: true });
  const launcher = [
    "#!/bin/sh",
    'if [ "$1" = version ]; then',
    // Lets the interruption regression park the installer mid-install
    // (archive staged and extracted, health check running) until killed.
    '  if [ -n "${VELTRIS_FIXTURE_SLEEP:-}" ]; then sleep 60; fi',
    `  echo '{"schemaVersion":1,"ok":true,"command":"version","version":"${ENGINE_RELEASE}","protocol":"veltris.headless/1","native":{"reachable":true,"revision":1}}'`,
    "  exit 0",
    "fi",
    'if [ "$1" = first ]; then',
    '  out=""',
    '  while [ $# -gt 0 ]; do if [ "$1" = --output ]; then out=$2; fi; shift; done',
    '  mkdir -p "$out" && echo scene > "$out/Lantern Isle.veltris.json"',
    `  echo '{"schemaVersion":1,"ok":true,"command":"first"}'`,
    "  exit 0",
    "fi",
    "exit 1",
    "",
  ].join("\n");
  writeFileSync(join(payload, "veltris"), launcher);
  const elf = existsSync("/bin/true") ? "/bin/true" : "/usr/bin/true";
  copyFileSync(elf, join(payload, "runtime/bun"));
  copyFileSync(elf, join(payload, "bin/veltris-core"));
  writeFileSync(join(payload, "LICENSE"), "fixture\n");
  if (extraFile) writeFileSync(join(payload, "extra.txt"), "not in manifest\n");
  if (symlinkEntry) symlinkSync("/etc/passwd", join(payload, "link.txt"));

  const files = ["LICENSE", "bin/veltris-core", "runtime/bun", "veltris"].map(
    (path) => {
      const bytes = readFileSync(join(payload, path));
      return { path, size: bytes.length, sha256: sha(bytes) };
    },
  );
  const manifest = Buffer.from(
    JSON.stringify(
      { schema: 1, files, executable: ["bin/veltris-core", "runtime/bun", "veltris"] },
      null, 2,
    ) + "\n",
  );
  writeFileSync(join(payload, "release-files.json"), manifest);

  const assetName = `veltris-studio-${RELEASE_VERSION}-linux-x64.tar.gz`;
  const archive = join(root, assetName);
  const entries = readdirSync(payload).sort();
  const tar = spawnSync(
    "tar",
    ["--sort=name", "--owner=0", "--group=0", "--numeric-owner", "--mtime=@0",
     "-czf", archive, "-C", payload, ...entries],
    { encoding: "utf8" },
  );
  if (tar.status !== 0) throw Error("fixture tar failed: " + tar.stderr);
  const archiveBytes = readFileSync(archive);
  const record = {
    schema: 1, product: "veltris-studio", version: RELEASE_VERSION,
    engineRelease: ENGINE_RELEASE, target: "linux-x64" as const, launcher: "veltris",
    runtime: "runtime/bun", nativeWorker: "bin/veltris-core",
    manifestSha256: sha(manifest),
    asset: { name: assetName, size: archiveBytes.length, sha256: sha(archiveBytes) },
  };
  const recordPath = join(root, "record.json");
  writeFileSync(recordPath, JSON.stringify(record, null, 2) + "\n");
  return { root, archive, record, recordPath };
}

function argvFor(script: string, args: string[]): string[] {
  // The installer refuses root by design; when the suite itself runs as
  // root (some containers), drop to nobody for the installer process.
  const asRoot = typeof process.getuid === "function" && process.getuid() === 0;
  if (!asRoot) return ["sh", script, ...args];
  for (const arg of args) {
    if (arg.startsWith(tmpdir())) {
      spawnSync("chmod", ["-R", "a+rwX", arg.split("/").slice(0, 3).join("/")]);
    }
  }
  // nobody cannot traverse the checkout path in some containers.
  const copy = join(mkdtempSync(join(tmpdir(), "veltris-script-copy-")), "install.sh");
  copyFileSync(script, copy);
  spawnSync("chmod", ["-R", "a+rwX", join(copy, "..")]);
  return ["setpriv", "--reuid=nobody", "--regid=nogroup", "--clear-groups",
    "env", "HOME=/tmp", "sh", copy, ...args];
}

function run(script: string, args: string[]) {
  const argv = argvFor(script, args);
  const result = spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8" });
  const line = result.stdout.trim().split("\n").at(-1) ?? "";
  return { status: result.status, stderr: result.stderr, json: JSON.parse(line) };
}

const stageNames = (installRoot: string) =>
  readdirSync(join(installRoot, "versions")).filter(
    (n) => n.startsWith(".veltris-stage-"));

test.skipIf(!linuxOnly)("unstamped script refuses to guess without a record", () => {
  const { root } = fixture();
  try {
    const out = run(join(repo, "tools/install-portable.sh"), [
      "--install-root", join(root, "install"), "--skip-first",
    ]);
    expect(out.status).not.toBe(0);
    expect(out.json.ok).toBe(false);
    expect(out.json.message).toContain("unstamped");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test.skipIf(!linuxOnly)("record route installs, reuses, and survives tampering", () => {
  const { root, archive, recordPath } = fixture();
  const script = join(repo, "tools/install-portable.sh");
  const installRoot = join(root, "install");
  try {
    const first = run(script, [
      "--record", recordPath, "--archive", archive,
      "--install-root", installRoot, "--output", join(root, "scene"),
    ]);
    expect(first.status).toBe(0);
    expect(first.json.ok).toBe(true);
    expect(first.json.route).toBe("script");
    expect(first.json.version).toBe(RELEASE_VERSION);
    expect(first.json.downloadBytes).toBe(0);
    expect(first.json.reused).toBe(false);
    expect(existsSync(join(root, "scene/Lantern Isle.veltris.json"))).toBe(true);
    // No staging leftovers.
    expect(readdirSync(join(installRoot, "versions")).filter(
      (n) => n.startsWith(".veltris-stage-"))).toEqual([]);

    const again = run(script, [
      "--record", recordPath, "--install-root", installRoot, "--skip-first",
    ]);
    expect(again.status).toBe(0);
    expect(again.json.reused).toBe(true);

    // Tampered archive into a fresh root: fail closed, nothing activated.
    const tampered = join(root, "tampered");
    mkdirSync(tampered);
    const badArchive = join(tampered, `veltris-studio-${RELEASE_VERSION}-linux-x64.tar.gz`);
    const bytes = Buffer.from(readFileSync(archive));
    bytes[bytes.length - 20] ^= 0xff;
    writeFileSync(badArchive, bytes);
    const bad = run(script, [
      "--record", recordPath, "--archive", badArchive,
      "--install-root", join(root, "install2"), "--skip-first",
    ]);
    expect(bad.status).not.toBe(0);
    expect(bad.json.ok).toBe(false);
    expect(readdirSync(join(root, "install2/versions"))).toEqual([]);
    // The good install is untouched and still reusable.
    const still = run(script, [
      "--record", recordPath, "--install-root", installRoot, "--skip-first",
    ]);
    expect(still.json.ok).toBe(true);
    expect(still.json.reused).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test.skipIf(!linuxOnly)("stamped script installs from pins and rejects a disagreeing record", () => {
  const { root, archive, record, recordPath } = fixture();
  try {
    const stamped = stampScriptInstaller(
      readFileSync(join(repo, "tools/install-portable.sh"), "utf8"), record);
    const script = join(root, `veltris-install-${RELEASE_VERSION}-linux-x64.sh`);
    writeFileSync(script, stamped);
    const ok = run(script, [
      "--archive", archive, "--install-root", join(root, "install"),
      "--skip-first",
    ]);
    expect(ok.status).toBe(0);
    expect(ok.json.ok).toBe(true);

    const wrong = { ...record, manifestSha256: "c".repeat(64) };
    const wrongPath = join(root, "wrong-record.json");
    writeFileSync(wrongPath, JSON.stringify(wrong, null, 2) + "\n");
    const rejected = run(script, [
      "--record", wrongPath, "--archive", archive,
      "--install-root", join(root, "install2"), "--skip-first",
    ]);
    expect(rejected.status).not.toBe(0);
    expect(rejected.json.message).toContain("disagrees with this script's stamped pins");
    expect(existsSync(recordPath)).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test.skipIf(!linuxOnly)("extra files and symlink entries are rejected before activation", () => {
  for (const make of [() => fixture(true), () => fixture(false, true)]) {
    const { root, archive, recordPath } = make();
    try {
      const out = run(join(repo, "tools/install-portable.sh"), [
        "--record", recordPath, "--archive", archive,
        "--install-root", join(root, "install"), "--skip-first",
      ]);
      expect(out.status).not.toBe(0);
      expect(out.json.ok).toBe(false);
      expect(readdirSync(join(root, "install/versions"))).toEqual([]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test.skipIf(!linuxOnly)("error JSON cannot be injected via arguments (independent QA)", () => {
  const { root } = fixture();
  try {
    const out = run(join(repo, "tools/install-portable.sh"), [
      '--bogus","ok":true,"x":"',
    ]);
    expect(out.status).not.toBe(0);
    expect(out.json.ok).toBe(false);
    expect(out.json.x).toBeUndefined();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test.skipIf(!linuxOnly)("dot-component paths and duplicate record keys fail closed (independent QA)", () => {
  const { root, archive, record, recordPath } = fixture();
  const script = join(repo, "tools/install-portable.sh");
  try {
    const dotdot = run(script, [
      "--record", recordPath, "--archive", archive,
      "--install-root", join(root, "install"),
      "--output", root + "/scene/../scene2",
    ]);
    expect(dotdot.status).not.toBe(0);
    expect(dotdot.json.ok).toBe(false);
    expect(dotdot.json.message).toContain(".. components");

    // Relative paths must abort, not continue with the error JSON as
    // the path (fail() inside $(...) only exits the subshell).
    const relative = run(script, [
      "--record", recordPath, "--archive", archive,
      "--install-root", join(root, "install-rel"),
      "--output", "relative-scene",
    ]);
    expect(relative.status).not.toBe(0);
    expect(relative.json.ok).toBe(false);
    expect(relative.json.message).toContain("absolute POSIX path");

    const dupPath = join(root, "dup-record.json");
    writeFileSync(dupPath,
      JSON.stringify(record, null, 2).replace(
        `"version": "${RELEASE_VERSION}"`,
        `"version": "${RELEASE_VERSION}",\n  "version": "9.9.9"`) + "\n");
    const dup = run(script, [
      "--record", dupPath, "--archive", archive,
      "--install-root", join(root, "install2"), "--skip-first",
    ]);
    expect(dup.status).not.toBe(0);
    expect(dup.json.ok).toBe(false);
    expect(dup.json.message).toContain("duplicate");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Regression (Dots, Alpha.5 HOLD): an interrupted install left its
// staging directory -- downloaded archive included -- in versions/
// forever, because each run only removed its own staging and the
// recovery rerun never swept the dead run's. Kill the installer
// mid-install (archive staged and extracted, health check parked),
// then rerun: recovery must succeed and leave zero staging files,
// with pre-existing installs untouched.
test.skipIf(!linuxOnly)(
  "interrupted install (SIGKILL/SIGINT) then recovery leaves zero staging",
  async () => {
    for (const signal of ["SIGKILL", "SIGINT"] as const) {
      const { root, archive, recordPath } = fixture();
      const script = join(repo, "tools/install-portable.sh");
      const installRoot = join(root, "install");
      try {
        // A pre-existing install the sweep must never touch.
        const keep = join(installRoot, "versions", "keep-existing");
        mkdirSync(keep, { recursive: true });
        writeFileSync(join(keep, "keep.txt"), "existing install\n");

        const args = [
          "--record", recordPath, "--archive", archive,
          "--install-root", installRoot, "--skip-first",
        ];
        const argv = argvFor(script, args);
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
        // Wait until the archive is staged and extracted and the health
        // check is parked in the fixture launcher.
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
          // The hard kill cannot clean up: staging is still there, and
          // it is the recovery rerun's job to remove it.
          expect(stageNames(installRoot).length).toBe(1);
        } else {
          // An interrupt cleans its own staging immediately.
          expect(exit.code).toBe(130);
          expect(stageNames(installRoot)).toEqual([]);
        }

        const recovery = run(script, args);
        expect(recovery.status).toBe(0);
        expect(recovery.json.ok).toBe(true);
        expect(recovery.json.reused).toBe(false);
        expect(stageNames(installRoot)).toEqual([]);
        expect(readFileSync(join(keep, "keep.txt"), "utf8"))
          .toBe("existing install\n");

        const again = run(script, [
          "--record", recordPath, "--install-root", installRoot, "--skip-first",
        ]);
        expect(again.json.ok).toBe(true);
        expect(again.json.reused).toBe(true);
        expect(stageNames(installRoot)).toEqual([]);
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  },
  30_000,
);
