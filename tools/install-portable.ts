/* SPDX-License-Identifier: Apache-2.0 */
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { inflateRawSync } from "node:zlib";

type JsonObject = Record<string, any>;
type Entry = { name: string; dir: boolean; method: number; flags: number; crc: number; size: number; compressed: number; offset: number; nameBytes: Buffer };
const CAP = 512 * 1024 * 1024;
const FILES = 16_000;
const HEADROOM = 32 * 1024 * 1024;
const REPO = "/mohammadfarooqi140-ux/veltris-studio/releases/download/";
const RELEASE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,59})?$/;
const DIGEST = /^[a-f0-9]{64}$/i;
const ASSET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\.zip$/;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const times: Record<string, number> = {};
const started = performance.now();
let tick = started;
let phase = "ARGS";
let stage: string | undefined;
let versions: string | undefined;

function jsonLine(value: unknown) {
  // JSON ASCII escapes preserve Unicode paths even through Windows OEM console decoding.
  console.log(JSON.stringify(value).replace(/[^\x00-\x7f]/g, code => "\\u" + code.charCodeAt(0).toString(16).padStart(4, "0")));
}
function elapsed(key: string) {
  const now = performance.now();
  times[key] = +(now - tick).toFixed(2);
  tick = now;
}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function type(o: unknown): o is JsonObject {
  return !!o && typeof o === "object" && !Array.isArray(o);
}
function args(argv: string[]) {
  const out: Record<string, string | boolean> = {};
  const spec = new Set(["--record", "--archive", "--install-root", "--output", "--profile", "--skip-first", "--help"]);
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]!;
    check(spec.has(key) && !(key in out), "Unknown or duplicate argument: " + key);
    if (key === "--skip-first" || key === "--help") { out[key] = true; continue; }
    const v = argv[++i];
    check(v && !v.startsWith("--"), "Missing value for " + key);
    out[key] = v;
  }
  return out;
}
function filePath(value: string) {
  const p = path.resolve(value);
  check(/^[A-Za-z]:\\/.test(p), "Choose a local fixed-drive path.");
  return p;
}
function statMaybe(p: string) {
  try { return fs.lstatSync(p); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}
function noLinks(p: string) {
  for (;;) {
    const s = statMaybe(p);
    if (s) {
      check(!s.isSymbolicLink(), "Reparse points are not allowed in installer paths: " + p);
      check(fs.realpathSync.native(p).toLowerCase() === p.toLowerCase(), "Installer paths must not resolve through links or aliases: " + p);
    }
    const parent = path.dirname(p);
    if (parent === p) break;
    p = parent;
  }
}
function relative(name: string) {
  check(name && name.length <= 240 && !/[\\:\x00-\x1f\x7f<>|?*"]/.test(name), "Invalid relative archive path.");
  for (const part of name.split("/")) {
    check(part && part !== "." && part !== ".." && !/^ |[ .]$|^(?:CON|PRN|AUX|NUL|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part),
      "Unsafe relative archive path: " + name);
  }
  return name;
}
function inside(folder: string, name: string) {
  return path.join(folder, ...relative(name).split("/"));
}
function number(n: unknown, lower: number, upper: number): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= lower && n <= upper;
}
function hash(p: string) {
  const fd = fs.openSync(p, "r");
  try {
    const h = createHash("sha256"), buf = Buffer.allocUnsafe(65536);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      h.update(buf.subarray(0, n));
    }
    return h.digest("hex");
  } finally { fs.closeSync(fd); }
}
function readJson(p: string, max = 1048576): JsonObject {
  const st = fs.statSync(p);
  check(st.isFile() && st.size <= max, "Invalid or excessive JSON file.");
  const j: unknown = JSON.parse(utf8.decode(fs.readFileSync(p)));
  check(type(j), "Expected a JSON object.");
  return j;
}
function matches(value: unknown, regex: RegExp): value is string {
  return typeof value === "string" && regex.test(value);
}
function metadata(r: JsonObject) {
  check(r.schema === 1 && r.product === "veltris-studio" && r.target === "windows-x64" &&
    matches(r.version, RELEASE) && matches(r.engineRelease, RELEASE) && matches(r.manifestSha256, DIGEST) &&
    type(r.asset) && matches(r.asset.name, ASSET) && matches(r.asset.sha256, DIGEST) && number(r.asset.size, 1, CAP) &&
    r.launcher === "veltris.cmd" && matches(r.runtime, /\.exe$/i) && matches(r.nativeWorker, /\.exe$/i),
    "The release record does not match the Windows x64 package schema.");
  relative(r.runtime);
  relative(r.nativeWorker);
  return r;
}
function pe64(file: string) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(64);
    check(fs.readSync(fd, buf, 0, 64, 0) === 64 && buf.readUInt16LE(0) === 0x5a4d, "Expected a Windows PE file: " + file);
    const head = buf.readUInt32LE(60);
    check(head >= 64 && fs.readSync(fd, buf, 0, 26, head) === 26 &&
      buf.readUInt32LE(0) === 0x4550 && buf.readUInt16LE(4) === 0x8664 && buf.readUInt16LE(24) === 0x20b,
      "Expected an AMD64 PE32+ component: " + file);
  } finally { fs.closeSync(fd); }
}
function free(p: string, bytes: number) {
  const d = fs.statfsSync(p);
  check(d.bavail * d.bsize >= bytes + HEADROOM, "Not enough free disk space; free space or select a different private drive.");
}
function official(u: URL, r: JsonObject, initial: boolean) {
  check(u.protocol === "https:" && !u.port && !u.username && !u.password && !u.hash,
    "Only normal HTTPS release-asset URLs are accepted.");
  if (u.hostname === "github.com") {
    const pieces = u.pathname.startsWith(REPO) ? u.pathname.slice(REPO.length).split("/") : [];
    check(!u.search && pieces.length === 2 && [r.version, "v" + r.version].includes(pieces[0]) &&
      pieces[1] === r.asset.name, "URL is not the pinned official release asset.");
  } else {
    check(!initial && ["release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-releases.githubusercontent.com"].includes(u.hostname),
      "Unapproved release asset host or redirect.");
  }
}
async function acquire(r: JsonObject, dest: string, local?: string) {
  if (local) {
    const source = filePath(local);
    noLinks(source);
    const f = fs.statSync(source);
    check(f.isFile() && path.basename(source) === r.asset.name && f.size === r.asset.size, "Local fixture name or size does not match the pinned record.");
    fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
    return;
  }
  check(typeof r.asset.url === "string", "No published URL in the trusted record. Use --archive to test the matching local fixture.");
  let u = new URL(r.asset.url);
  for (let hop = 0; hop <= 5; hop++) {
    official(u, r, hop === 0);
    const response = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(120_000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      check(location, "Release redirect lacks a location.");
      u = new URL(location, u);
      continue;
    }
    const length = response.headers.get("content-length");
    check(response.status === 200 && response.body && (length === null || Number(length) === r.asset.size), "Release response status or size does not match the pinned record.");
    const fd = fs.openSync(dest, "wx");
    try {
      let bytes = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.length;
        check(bytes <= r.asset.size, "Release download exceeds its pinned size.");
        let n = 0;
        while (n < value.length) {
          const written = fs.writeSync(fd, value, n, value.length - n);
          check(written > 0, "Short write while acquiring release.");
          n += written;
        }
      }
      check(bytes === r.asset.size, "Interrupted or incomplete release asset.");
    } finally { fs.closeSync(fd); }
    return;
  }
  throw new Error("Too many release asset redirects.");
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let b = 0; b < 8; b++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : c >>> 1;
  return c;
});
function crc32(data: Buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zipPlan(data: Buffer) {
  check(data.length >= 22, "Incomplete ZIP end record.");
  let end = data.length - 22;
  const earliest = Math.max(0, end - 65535);
  for (; end >= earliest; end--) {
    if (data.readUInt32LE(end) === 0x06054b50 && end + 22 + data.readUInt16LE(end + 20) === data.length) break;
  }
  check(end >= earliest && data.readUInt16LE(end + 4) === 0 && data.readUInt16LE(end + 6) === 0, "Incomplete or multi-volume ZIP archive.");
  const count = data.readUInt16LE(end + 10);
  const offset = data.readUInt32LE(end + 16);
  check(count >= 2 && count <= FILES && count === data.readUInt16LE(end + 8) && offset + data.readUInt32LE(end + 12) === end, "Invalid ZIP central-directory extent or entry count.");
  const used = new Map<string, Entry>();
  let pos = offset, total = 0;
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && data.readUInt32LE(pos) === 0x02014b50, "Malformed ZIP central record.");
    const flags = data.readUInt16LE(pos + 8), method = data.readUInt16LE(pos + 10);
    const crc = data.readUInt32LE(pos + 16), compressed = data.readUInt32LE(pos + 20), size = data.readUInt32LE(pos + 24);
    const n = data.readUInt16LE(pos + 28), x = data.readUInt16LE(pos + 30), comment = data.readUInt16LE(pos + 32), disk = data.readUInt16LE(pos + 34);
    const attrs = data.readUInt32LE(pos + 38), local = data.readUInt32LE(pos + 42);
    check((flags & ~0x080e) === 0 && [0, 8].includes(method) && disk === 0 &&
      local + 30 <= offset && pos + 46 + n + x + comment <= end, "Unsupported or malformed ZIP entry.");
    const nameBytes = data.subarray(pos + 46, pos + 46 + n);
    const rawName = utf8.decode(nameBytes);
    const dir = rawName.endsWith("/");
    const name = relative(dir ? rawName.slice(0,-1) : rawName);
    const mode = (attrs >>> 16) & 0xf000;
    check([0, 0x4000, 0x8000].includes(mode) && !(attrs & 0x400) &&
      (mode !== 0x4000 || dir) && (!dir || (!compressed && !size)), "Archive links or special files are not allowed.");
    check(!used.has(name.toLowerCase()), "Duplicate Windows archive name.");
    total += size;
    check(total <= CAP && size <= CAP && compressed <= CAP, "Archive exceeds the expansion limit.");
    used.set(name.toLowerCase(), { name, dir, method, flags, crc, size, compressed, offset: local, nameBytes });
    pos += 46 + n + x + comment;
  }
  check(pos === end, "Unexpected data in the ZIP central directory.");
  const spans: [number, number][] = [];
  for (const [name, e] of used) {
    let i = name.lastIndexOf("/");
    while (i >= 0) {
      const parent = name.slice(0, i);
      check(!used.has(parent) || used.get(parent)!.dir, "Archive file conflicts with a parent directory.");
      i = parent.lastIndexOf("/");
    }
    const o = e.offset;
    check(data.readUInt32LE(o) === 0x04034b50 && data.readUInt16LE(o + 6) === e.flags &&
      data.readUInt16LE(o + 8) === e.method, "ZIP local header differs from its central entry.");
    const localNames = data.readUInt16LE(o + 26), localExtra = data.readUInt16LE(o + 28);
    const body = o + 30 + localNames + localExtra;
    check(body + e.compressed <= offset && localNames === e.nameBytes.length &&
      data.subarray(o + 30, o + 30 + localNames).equals(e.nameBytes), "ZIP local path or content span is inconsistent.");
    if (!(e.flags & 8)) {
      check(data.readUInt32LE(o + 14) === e.crc && data.readUInt32LE(o + 18) === e.compressed &&
        data.readUInt32LE(o + 22) === e.size, "ZIP local integrity fields differ from the central entry.");
    }
    spans.push([o, body + e.compressed]);
    e.offset = body;
  }
  spans.sort((a,b) => a[0]-b[0]);
  for (let i = 1; i < spans.length; i++) check(spans[i]![0] >= spans[i-1]![1], "Overlapping ZIP entry spans.");
  return { entries: [...used.values()], total };
}
function expand(zip: string, folder: string) {
  const data = fs.readFileSync(zip);
  const plan = zipPlan(data);
  free(folder, plan.total);
  for (const e of plan.entries) {
    if (e.dir) continue;
    const contents = data.subarray(e.offset, e.offset + e.compressed);
    const output = e.method === 8 ? inflateRawSync(contents, { maxOutputLength: Math.max(1, e.size) }) : contents;
    check(output.length === e.size && crc32(output) === e.crc, "ZIP entry length or CRC mismatch: " + e.name);
    const dest = inside(folder, e.name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, output, { flag: "wx" });
  }
}
function verify(folder: string, r: JsonObject) {
  noLinks(folder);
  const file = inside(folder, "release-files.json");
  check(statMaybe(file)?.isFile(), "Installed release manifest is missing.");
  noLinks(file);
  check(hash(file) === r.manifestSha256.toLowerCase(), "Installed release manifest hash mismatch.");
  const manifest = readJson(file, 4194304);
  check(manifest.schema === 1 && Array.isArray(manifest.files) && manifest.files.length >= 3 && manifest.files.length <= FILES, "Invalid installed release manifest.");
  const expected = new Map<string, JsonObject>();
  for (const e of manifest.files) {
    check(type(e) && typeof e.path === "string" && number(e.size, 0, CAP) && matches(e.sha256, DIGEST), "Invalid installed release-file record.");
    const name = relative(e.path).toLowerCase();
    check(name !== "release-files.json" && !expected.has(name), "Colliding installed release-file record.");
    expected.set(name, e);
  }
  for (const name of [r.launcher, r.runtime, r.nativeWorker]) check(expected.has(name.toLowerCase()), "Required installed component not listed: " + name);
  let total = fs.statSync(file).size;
  const found = new Set<string>();
  const queue = [folder];
  while (queue.length) {
    const dir = queue.pop()!;
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, f.name);
      check(!f.isSymbolicLink() && fs.realpathSync.native(absolute).toLowerCase() === absolute.toLowerCase(), "Unexpected reparse point in install.");
      if (f.isDirectory()) { queue.push(absolute); continue; }
      const key = path.relative(folder, absolute).replaceAll("\\","/").toLowerCase();
      if (key === "release-files.json") continue;
      const meta = expected.get(key);
      check(f.isFile() && meta && !found.has(key) && fs.statSync(absolute).size === meta.size &&
        hash(absolute) === meta.sha256.toLowerCase(), "Unexpected, missing or changed installed file: " + key);
      found.add(key);
      total += meta.size;
      check(total <= CAP, "Installed files exceed the release limit.");
    }
  }
  check(found.size === expected.size, "The installed release is missing files.");
  pe64(inside(folder, r.runtime));
  pe64(inside(folder, r.nativeWorker));
  return total;
}
function launch(folder: string, r: JsonObject, verb: "version" | "first", output: string | undefined, profile: string) {
  const launcher = inside(folder, r.launcher);
  for (const p of [launcher, output ?? ""]) {
    check(!/[&|<>^%!()"\x00-\x1f]/.test(p), "Launcher paths cannot contain Windows command-shell metacharacters; spaces and Unicode are supported.");
  }
  const system = process.env.SystemRoot;
  check(system && /^[A-Z]:\\[^&|<>^%!()"\x00-\x1f]+$/i.test(system), "Cannot locate the normal Windows command host.");
  const cmd = path.join(system, "System32", "cmd.exe");
  const argumentsStr = '""' + launcher + '" ' + verb +
    (verb === "first" ? ' --output "' + output + '" --profile ' + profile : "") + '"';
  const result = spawnSync(cmd, ["/d", "/s", "/c", argumentsStr], {
    cwd: folder, windowsHide: true, windowsVerbatimArguments: true, encoding: "utf8", timeout: 120000, maxBuffer: 2 * 1024 * 1024,
  });
  if (result.stderr) process.stderr.write(result.stderr);
  check(!result.error && result.status === 0, "Launcher " + verb + " failed; inspect diagnostics for an unavailable runtime, DLL or worker. " + (result.error?.message ?? ""));
  const json: unknown = JSON.parse(result.stdout);
  check(type(json) && json.ok === true, "Launcher did not report success.");
  if (verb === "version") {
    check(json.version === r.engineRelease && json.native?.reachable === true, "The bundled native worker is unavailable or the engine release mismatched.");
  }
  return json;
}
async function main() {
  const a = args(process.argv.slice(2));
  if (a["--help"]) {
    jsonLine({ schema: 1, ok: true, usage: "veltris-install --record <trusted.json> [--archive <local.zip>] [--install-root <dir>] [--output <new-project-dir>] [--profile auto|cpu] [--skip-first]" });
    return;
  }
  phase = "HOST";
  check(process.platform === "win32" && process.arch === "x64" &&
    (process.env.PROCESSOR_ARCHITEW6432 ?? process.env.PROCESSOR_ARCHITECTURE ?? "").toUpperCase() === "AMD64",
    "Portable support is Windows x64 only. Use the separately documented source path on other hosts.");
  phase = "RECORD";
  check(typeof a["--record"] === "string", "Pass --record with a trusted release JSON.");
  const recordPath = filePath(a["--record"]);
  noLinks(recordPath);
  const r = metadata(readJson(recordPath));
  const profile = a["--profile"] ?? "auto";
  check(profile === "auto" || profile === "cpu", "Use --profile auto or cpu.");
  elapsed("hostAndRecord");
  phase = "DESTINATION";
  check(a["--install-root"] || process.env.LOCALAPPDATA, "Specify a writable per-user installation root.");
  const root = filePath(String(a["--install-root"] ?? path.join(process.env.LOCALAPPDATA!, "Veltris Studio")));
  versions = path.join(root, "versions");
  noLinks(versions);
  let project: string | undefined;
  if (!a["--skip-first"]) {
    project = filePath(String(a["--output"] ?? path.join(root, "Projects", "Lantern Isle " + new Date().toISOString().replace(/[:.]/g,"-") + " " + crypto.randomUUID().slice(0, 8))));
    const v = versions.toLowerCase(), p = project.toLowerCase(), r = root.toLowerCase();
    check(p !== v && !p.startsWith(v + "\\") && p !== r && !r.startsWith(p.replace(/\\$/,"") + "\\"), "Project and application versions must use separate folders.");
    noLinks(project);
    check(!statMaybe(project), "Choose a new project folder; existing projects are never overwritten.");
    fs.mkdirSync(path.dirname(project), { recursive: true });
  }
  fs.mkdirSync(versions, { recursive: true });
  const install = path.join(versions, r.version + "-" + r.asset.sha256.slice(0, 24).toLowerCase());
  elapsed("destination");
  const reused = !!statMaybe(install);
  let installedBytes: number;
  let health: JsonObject;
  if (reused) {
    phase = "REUSE_VALIDATION";
    installedBytes = verify(install, r);
    elapsed("installedVerification");
    phase = "LAUNCHER_HEALTH";
    health = launch(install, r, "version", undefined, profile);
    elapsed("nativeHealth");
  } else {
    free(versions, r.asset.size);
    stage = fs.mkdtempSync(path.join(versions, ".veltris-stage-"));
    const zip = path.join(stage, "asset.zip");
    phase = "ACQUISITION";
    await acquire(r, zip, typeof a["--archive"] === "string" ? a["--archive"] : undefined);
    elapsed("acquisition");
    phase = "ASSET_VERIFICATION";
    check(fs.statSync(zip).size === r.asset.size && hash(zip) === r.asset.sha256.toLowerCase(), "ZIP size or SHA-256 does not match the trusted record.");
    elapsed("archiveVerification");
    phase = "EXTRACTION";
    const payload = path.join(stage, "payload");
    fs.mkdirSync(payload);
    expand(zip, payload);
    elapsed("extraction");
    phase = "PAYLOAD_VERIFICATION";
    installedBytes = verify(payload, r);
    elapsed("installedVerification");
    phase = "LAUNCHER_HEALTH";
    health = launch(payload, r, "version", undefined, profile);
    elapsed("nativeHealth");
    phase = "ACTIVATION";
    check(!statMaybe(install), "Another install used this version path first; rerun to verify reuse.");
    fs.renameSync(payload, install);
    elapsed("activation");
  }
  let scene: JsonObject | null = null;
  if (project) {
    phase = "FIRST_SCENE";
    scene = launch(install, r, "first", project, profile);
    elapsed("firstScene");
  }
  jsonLine({ schema: 1, ok: true, version: r.version, engineRelease: r.engineRelease, target: r.target,
    reused, installPath: install, installedBytes, archiveSha256: r.asset.sha256, health, scene, timingsMs: times, totalMs: +(performance.now() - started).toFixed(2) });
}
try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write("Veltris installer [" + phase + "]: " + message + "\n");
  jsonLine({ schema: 1, ok: false, errorCode: phase, message, timingsMs: times });
  process.exitCode = 1;
} finally {
  if (stage && versions) {
    try {
      noLinks(stage);
      if (path.dirname(stage) === versions && /^\.veltris-stage-[A-Za-z0-9]{6}$/.test(path.basename(stage))) {
        fs.rmSync(stage, { recursive: true });
      }
    } catch { process.stderr.write("Could not remove the owned staging directory; no installed version was removed.\n"); }
  }
}
