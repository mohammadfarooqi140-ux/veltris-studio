/**
 * Sealed-distribution regression tests (alpha.5 HOLD blocker 1).
 *
 * Alpha.3 shipped candidates without examples/forms.mjs because the portable
 * allowlist omitted runtime dependencies that live outside the packaged
 * roots; the fix (59d68e70: 8 allowlist files + dependency-closure guard in
 * tools/build-portable.ts) was then lost when alpha.5 branched from the
 * pre-fix base 96a447f and a snapshot upsert overwrote main's builder.
 * Source tests stayed green both times: only the sealed archive was broken.
 *
 * This suite therefore checks the archive itself, independently of the
 * builder's own guard (no shared code, so a guard bug cannot mask itself):
 *
 *  1. Runtime dependency completeness: every relative import / dynamic
 *     import / require / `new URL(..., import.meta.url)` /
 *     `Bun.file(join(import.meta.dir, ...))` reference in a packaged module
 *     resolves to a file inside the archive, and every bare specifier is a
 *     node:/bun: builtin or resolves inside packaged node_modules.
 *  2. Timed animation preview from the sealed package: the packaged MCP
 *     server (launcher, --full) authors a clip and renders
 *     animation_preview frames at two times; both must be PNGs and differ.
 *     A packaged-module import probe (simulation/fixture, motion05) runs
 *     under the archive's own bundled runtime, exercising the
 *     forms.mjs/marseille.mjs chain that broke.
 *
 * Point it at a built archive (CI does this after the portable build):
 *   VELTRIS_SEALED_ARCHIVE=/path/to/veltris-studio-<v>-<target>.tar.gz|.zip \
 *     bun test tools/sealed-archive.test.ts
 * or at an extracted/install tree: VELTRIS_SEALED_DIR=/path/to/install
 * Without either, only the synthetic closure-checker tests run and the
 * sealed tests are skipped by name (never silently passed).
 */
import { describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

const isWin = process.platform === "win32";

/** All files under root, as forward-slash relative paths. */
function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(relative(root, full).split(sep).join("/"));
    }
  };
  walk(root);
  return out.sort();
}

const REF_PATTERNS = [
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["'](\.[^"']+)["']/g,
  /new URL\(\s*["'](\.[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g,
  /Bun\.file\(\s*join\(\s*import\.meta\.dir\s*,\s*["']([^"']+)["']\s*\)\s*\)/g,
];
// Charset keeps `from "..."` inside prose/template strings out of scope.
const BARE_PATTERN =
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["']((?:@[\w.-]+\/)?[\w.-]+(?:\/[\w./-]*)?)["']/g;

/**
 * Dependency-closure violations inside a sealed tree: references from
 * packaged modules to files that are not in the tree. Returns sorted
 * "target <- importer" lines; empty means the archive is self-contained.
 */
export function closureViolations(root: string): string[] {
  const files = listFiles(root);
  const packaged = new Set(isWin ? files.map((f) => f.toLowerCase()) : files);
  const key = (p: string) => (isWin ? p.toLowerCase() : p);
  const resolveRef = (importer: string, spec: string): string | null => {
    const base = join(dirname(importer), spec).split(sep).join("/");
    const candidates = [
      base,
      ...[".ts", ".tsx", ".js", ".mjs", ".cjs", ".json", ".d.mts", ".d.ts"].map((e) => base + e),
      ...[".ts", ".js", ".mjs"].map((e) => base + "/index" + e),
    ];
    if (base.endsWith(".js")) candidates.push(base.slice(0, -3) + ".ts", base.slice(0, -3) + ".mjs");
    for (const c of candidates) if (packaged.has(key(c))) return c;
    return null;
  };
  const missing = new Map<string, Set<string>>();
  const note = (target: string, from: string) => {
    if (!missing.has(target)) missing.set(target, new Set());
    missing.get(target)!.add(from);
  };
  for (const path of files) {
    if (!/\.(?:ts|js|mjs|cjs)$/.test(path) || path.startsWith("node_modules/")) continue;
    const text = readFileSync(join(root, path), "utf8");
    for (const pattern of REF_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        const spec = match[1]!.startsWith(".") ? match[1]! : "./" + match[1]!;
        if (!resolveRef(path, spec)) {
          // Report the normalised target the reference points at.
          note(join(dirname(path), spec).split(sep).join("/"), path);
        }
      }
    }
    for (const match of text.matchAll(BARE_PATTERN)) {
      const spec = match[1]!;
      if (spec.startsWith(".") || spec.startsWith("node:") || spec.startsWith("bun:")) continue;
      const target =
        spec === "three"
          ? "node_modules/three/build/three.module.js"
          : spec.startsWith("three/")
            ? "node_modules/three/" + spec.slice("three/".length).replace(/^addons\//, "examples/jsm/")
            : "node_modules/" + spec;
      if (!packaged.has(key(target))) note(target, path);
    }
  }
  return [...missing.entries()]
    .sort()
    .map(([target, from]) => target + " <- " + [...from].sort().join(", "));
}

describe("closure checker (synthetic sealed trees)", () => {
  function syntheticTree(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "veltris-sealed-synthetic-"));
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    return root;
  }

  test("flags the alpha.3/alpha.5 failure shape: packaged module importing unshipped examples/forms.mjs", () => {
    const root = syntheticTree({
      "simulation/harbour.ts": "import { form } from '../examples/forms.mjs';\nexport const x = form;\n",
      "simulation/fixture.ts": "import { marseilleCommands } from '../examples/marseille.mjs';\nexport const y = marseilleCommands;\n",
      "app/server.ts": "const page = Bun.file(join(import.meta.dir, 'index.html'));\nexport const z = page;\n",
    });
    try {
      const violations = closureViolations(root);
      expect(violations).toEqual([
        "app/index.html <- app/server.ts",
        "examples/forms.mjs <- simulation/harbour.ts",
        "examples/marseille.mjs <- simulation/fixture.ts",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("passes a self-contained tree (relative, index, three, node: and bun: specifiers)", () => {
    const root = syntheticTree({
      "mcp/server.ts":
        "import { readFileSync } from 'node:fs';\nimport { test } from 'bun:test';\n" +
        "import * as THREE from 'three';\nimport { helper } from './helper';\n" +
        "import { forms } from '../examples/forms.mjs';\nexport const all = [readFileSync, test, THREE, helper, forms];\n",
      "mcp/helper.ts": "export const helper = 1;\n",
      "examples/forms.mjs": "export const forms = [];\n",
      "node_modules/three/build/three.module.js": "export const THREE = {};\n",
    });
    try {
      expect(closureViolations(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("flags an unshipped bare dependency", () => {
    const root = syntheticTree({
      "mcp/server.ts": "import leftPad from 'left-pad';\nexport const x = leftPad;\n",
    });
    try {
      expect(closureViolations(root)).toEqual(["node_modules/left-pad <- mcp/server.ts"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// --- Sealed archive under test (env-gated; CI sets VELTRIS_SEALED_ARCHIVE) ---

const sealedArchive = process.env.VELTRIS_SEALED_ARCHIVE;
const sealedDir = process.env.VELTRIS_SEALED_DIR;
const sealedTest = sealedArchive || sealedDir ? test : test.skip;

let extractedRoot: string | null = null;
function sealedRoot(): string {
  if (sealedDir) return sealedDir;
  if (extractedRoot) return extractedRoot;
  const root = mkdtempSync(join(tmpdir(), "veltris-sealed-archive-"));
  // bsdtar (Windows 10+ tar.exe, GNU tar on Linux) extracts both .zip and
  // .tar.gz; the archive is the exact distribution artifact, unmodified.
  // Extract by basename from the archive's own directory: GNU tar (the
  // tar.exe Git Bash puts on PATH on Windows runners) parses an absolute
  // "D:\..." archive operand as a remote host ("Cannot connect to D").
  const archivePath = resolve(sealedArchive!);
  // Windows ships a .zip, which GNU tar cannot read ("This does not look
  // like a tar archive"); the bsdtar at System32\tar.exe reads both.
  const tarExe = isWin
    ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";
  const res = spawnSync(tarExe, ["-xf", basename(archivePath), "-C", root], {
    cwd: dirname(archivePath), encoding: "utf8",
  });
  if (res.status !== 0) throw new Error("tar extract failed: " + (res.stderr || res.status));
  extractedRoot = root;
  return root;
}

describe("sealed distribution archive", () => {
  sealedTest("runtime dependency completeness: all packaged module imports resolve inside the archive", () => {
    const root = sealedRoot();
    const files = listFiles(root);
    // The eight alpha.3-fix files, by name, so a regression report says
    // exactly what fell out of the package again.
    for (const required of [
      "examples/forms.mjs", "examples/marseille.mjs", "examples/builder.mjs",
      "examples/brig.mjs", "examples/waterfront.mjs", "examples/houses.mjs",
      "app/index.html", "app/studio.css",
    ]) {
      expect(files).toContain(required);
    }
    expect(closureViolations(root)).toEqual([]);
  }, 120_000);

  sealedTest("packaged modules import under the bundled runtime (forms/marseille chain)", () => {
    const root = sealedRoot();
    const runtime = join(root, isWin ? "runtime/bun.exe" : "runtime/bun");
    expect(existsSync(runtime)).toBe(true);
    const probe = join(root, "sealed-import-probe.mjs");
    writeFileSync(probe, [
      "const fixture = await import('./simulation/fixture.ts');",
      "const motion = await import('./motion05/index.ts');",
      "const harbour = await import('./simulation/harbour.ts');",
      "if (typeof fixture.fixture !== 'function') throw new Error('simulation/fixture export missing');",
      "if (typeof motion.bakeMotion !== 'function') throw new Error('motion05 export missing');",
      "console.log(JSON.stringify({ ok: true, harbour: Object.keys(harbour).length }));",
    ].join("\n"));
    try {
      const res = spawnSync(runtime, ["--no-env-file", probe], {
        cwd: root, encoding: "utf8", timeout: 60_000,
      });
      expect(res.stderr).not.toContain("Cannot find module");
      expect(res.status).toBe(0);
      expect(JSON.parse(res.stdout.trim().split("\n").at(-1)!).ok).toBe(true);
    } finally {
      rmSync(probe, { force: true });
    }
  }, 120_000);

  sealedTest("timed animation preview from the sealed package (packaged MCP, --full)", async () => {
    const root = sealedRoot();
    const launcher = join(root, isWin ? "veltris.cmd" : "veltris");
    expect(existsSync(launcher)).toBe(true);
    const workspace = mkdtempSync(join(tmpdir(), "veltris-sealed-workspace-"));
    const child = spawn(launcher, ["mcp", "--full", "--workspace", workspace], {
      cwd: workspace,
      stdio: ["pipe", "pipe", "pipe"],
      shell: isWin,
    });
    let stderr = "";
    child.stderr.on("data", (d) => { stderr += d; });
    const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
    let buffer = "";
    child.stdout.on("data", (d) => {
      buffer += d;
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        const waiter = pending.get(msg.id);
        if (waiter) { pending.delete(msg.id); waiter.resolve(msg); }
      }
    });
    let nextId = 1;
    const rpc = (method: string, params: unknown = {}) =>
      new Promise<any>((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(
          () => reject(new Error("MCP " + method + " timed out; stderr: " + stderr)), 60_000);
        pending.set(id, {
          resolve: (v) => { clearTimeout(timer); resolve(v); },
          reject,
        });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const msg = await rpc("tools/call", { name, arguments: args });
      const result = msg.result;
      if (!result || result.isError) {
        throw new Error(name + " failed: " + JSON.stringify(msg).slice(0, 2000) + " stderr: " + stderr);
      }
      return result.structuredContent ?? JSON.parse(result.content[0].text);
    };
    try {
      const init = await rpc("initialize", {
        protocolVersion: "2025-11-25", capabilities: {},
        clientInfo: { name: "sealed-archive-test", version: "0" },
      });
      expect(init.result.serverInfo.name).toBe("veltris-studio");
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

      await call("project.create", { name: "sealed-preview", brief: "sealed archive regression" });
      await call("material_create", { id: "steel", color: "#8a929c", roughness: 0.35, metallic: 0.9 });
      await call("create_box", { id: "block", name: "Block", size: [2, 1, 1], position: [0, 0.5, 0], material_id: "steel" });
      await call("create_sphere", { id: "ball", radius: 0.5, position: [0, 1.5, 0], material_id: "steel" });
      await call("light_create", { id: "sun", type: "directional", position: [5, 8, 4], target: [0, 0, 0], color: "#fff2dd", intensity: 2.2 });
      await call("frame_object", { id: "block", camera_id: "cam-main" });
      await call("animation_create_clip", {
        id: "bob", duration: 2, loop: true,
        tracks: [{ target: "ball", channel: "position", keys: [
          { time: 0, value: [0, 1.5, 0] }, { time: 1, value: [0, 3, 0] }, { time: 2, value: [0, 1.5, 0] }] }],
      });
      const frame0 = await call("animation_preview", { clip_id: "bob", time: 0, camera_id: "cam-main", width: 256, height: 192 });
      const frame1 = await call("animation_preview", { clip_id: "bob", time: 1, camera_id: "cam-main", width: 256, height: 192 });
      for (const frame of [frame0, frame1]) {
        expect(frame.mime).toBe("image/png");
        expect(frame.bytes).toBeGreaterThan(1000);
      }
      // Timed preview must actually move: the two frames differ.
      const pngOf = (frame: any): Buffer =>
        typeof frame.base64 === "string"
          ? Buffer.from(frame.base64, "base64")
          : readFileSync(join(workspace, frame.file));
      const png0 = pngOf(frame0);
      const png1 = pngOf(frame1);
      expect(png0.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      expect(png0.length).toBe(frame0.bytes);
      expect(png1.length).toBe(frame1.bytes);
      expect(png0.equals(png1)).toBe(false);
    } finally {
      child.stdin.end();
      child.kill();
      // On Windows the .cmd wrapper can keep the workspace as its cwd for
      // a moment after kill(); removing it then throws EPERM and would
      // fail an otherwise-passing preview. Wait for exit, retry, and
      // never let temp cleanup mask the test result.
      await Promise.race([
        new Promise((r) => child.once("close", r)),
        new Promise((r) => setTimeout(r, 5_000)),
      ]);
      try {
        rmSync(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch { /* temp dir; the OS reaps it */ }
    }
  }, 180_000);
});
