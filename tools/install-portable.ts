/* SPDX-License-Identifier: Apache-2.0 */
/*
 * Veltris Studio portable installer (Windows x64 and Linux x64).
 *
 * Compiled per platform, e.g.:
 *   bun build --compile tools/install-portable.ts --outfile veltris-install-<version>-windows-x64.exe
 *   bun build --compile tools/install-portable.ts --outfile veltris-install-<version>-linux-x64
 *
 * Trust model: the --record JSON is the pinned, trusted release record.
 *   schema 1: a single-target record (target must match this host).
 *   schema 2: { schema: 2, product, version, engineRelease,
 *               targets: { "windows-x64": <record>, "linux-x64": <record> } }
 *             The host target is selected; a missing target is an error.
 * The archive (Windows .zip / Linux .tar.gz) is size- and SHA-256-verified
 * against the record before extraction, every extracted file is verified
 * against release-files.json (whose own hash is pinned in the record), and
 * the payload is health-checked through its launcher before an atomic
 * rename activates it. Existing projects are never overwritten.
 * Linux installs are per-user (~/.local/share/veltris-studio by default);
 * no sudo is needed or wanted.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { gunzipSync, inflateRawSync } from "node:zlib";

type JsonObject = Record<string, any>;
type Target = "windows-x64" | "linux-x64";
type Entry = { name: string; dir: boolean; method: number; flags: number; crc: number; size: number; compressed: number; offset: number; nameBytes: Buffer };
type TarEntry = { name: string; dir: boolean; size: number; offset: number };
const CAP = 512 * 1024 * 1024;
const TAR_CAP = CAP + 32 * 1024 * 1024; // payload cap plus ustar headers/padding
const FILES = 16_000;
const HEADROOM = 32 * 1024 * 1024;
const REPO = "/mohammadfarooqi140-ux/veltris-studio/releases/download/";
const RELEASE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,59})?$/;
const DIGEST = /^[a-f0-9]{64}$/i;
const ASSET_ZIP = /^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\.zip$/;
const ASSET_TGZ = /^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\.tar\.gz$/;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const times: Record<string, number> = {};
const started = performance.now();
let tick = started;
let phase = "ARGS";
let stage: string | undefined;
let versions: string | undefined;
let hostTarget: Target | undefined;
let recordSchema = 1;

const isLinux = () => hostTarget === "linux-x64";
// Windows paths/names compare case-insensitively; Linux is case-sensitive.
const keyOf = (name: string) => (isLinux() ? name : name.toLowerCase());
const samePath = (a: string, b: string) => (isLinux() ? a === b : a.toLowerCase() === b.toLowerCase());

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
function host(): Target {
  const { platform, arch } = process;
  if (platform === "win32") {
    check(arch === "x64" &&
      (process.env.PROCESSOR_ARCHITEW6432 ?? process.env.PROCESSOR_ARCHITECTURE ?? "").toUpperCase() === "AMD64",
      "This is not a Windows x64 (AMD64) host. Portable support is Windows x64 and Linux x64 only; use the separately documented source path on Windows ARM or other hosts.");
    return "windows-x64";
  }
  if (platform === "linux") {
    check(arch === "x64",
      "This is a Linux " + arch + " host. The portable package is Linux x64 (x86_64) only, verified on Ubuntu 24.04 x64; use an x86_64 machine or the separately documented source path. Do not try to run the x64 package under emulation.");
    return "linux-x64";
  }
  if (platform === "darwin") {
    throw new Error("macOS (" + arch + ") is not supported by the portable package. Supported hosts are Windows x64 and Linux x64 (Ubuntu 24.04 x64 verified); use one of those, or the separately documented source path.");
  }
  throw new Error("Unsupported host " + platform + "/" + arch + ". Supported hosts are Windows x64 and Linux x64 (Ubuntu 24.04 x64 verified); use one of those, or the separately documented source path.");
}
function filePath(value: string) {
  check(!value.includes("\0"), "Paths must not contain NUL bytes.");
  if (isLinux()) {
    check(value.startsWith("/") && !value.startsWith("//"),
      "Use an absolute POSIX path (starting with a single /): " + value);
    const p = path.posix.normalize(value);
    check(p !== "/" && !/^\/(?:proc|sys|dev)(?:\/|$)/.test(p),
      "Choose a normal per-user filesystem path, not a system pseudo-filesystem: " + value);
    return p;
  }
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
      check(!s.isSymbolicLink(), (isLinux() ? "Symlinks are not allowed in installer paths: " : "Reparse points are not allowed in installer paths: ") + p);
      check(samePath(fs.realpathSync.native(p), p),
        "Installer paths must not resolve through " + (isLinux() ? "symlinks" : "links or aliases") + ": " + p);
    }
    const parent = path.dirname(p);
    if (parent === p) break;
    p = parent;
  }
}
function relative(name: string) {
  check(name && name.length <= 240 && !/[\\\x00-\x1f\x7f]/.test(name), "Invalid relative archive path.");
  if (!isLinux()) {
    check(!/[:<>|?*"]/.test(name), "Invalid relative archive path.");
  }
  for (const part of name.split("/")) {
    check(part && part !== "." && part !== "..", "Unsafe relative archive path: " + name);
    if (!isLinux()) {
      check(!/^ |[ .]$|^(?:CON|PRN|AUX|NUL|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part),
        "Unsafe relative archive path: " + name);
    }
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
function metadata(raw: JsonObject) {
  check(hostTarget, "Host target was not determined.");
  let r: JsonObject;
  if (raw.schema === 2) {
    recordSchema = 2;
    check(raw.product === "veltris-studio" && matches(raw.version, RELEASE) &&
      matches(raw.engineRelease, RELEASE) && type(raw.targets),
      "The combined release record does not match the schema 2 package schema.");
    const names = Object.keys(raw.targets);
    check(names.length >= 1 && names.every(n => n === "windows-x64" || n === "linux-x64"),
      "The combined release record lists an unknown target; expected windows-x64 and/or linux-x64.");
    const inner = raw.targets[hostTarget];
    check(type(inner),
      "This release record has no " + hostTarget + " target (it contains: " + names.join(", ") +
      "). Download the " + hostTarget + " installer and record for this machine instead of using another platform's package.");
    check((inner.schema === undefined || inner.schema === 1) &&
      (inner.product === undefined || inner.product === raw.product) &&
      (inner.version === undefined || inner.version === raw.version) &&
      (inner.engineRelease === undefined || inner.engineRelease === raw.engineRelease) &&
      (inner.target === undefined || inner.target === hostTarget),
      "The " + hostTarget + " target record disagrees with the combined record header.");
    r = { ...inner, schema: 1, product: raw.product, version: raw.version, engineRelease: raw.engineRelease, target: hostTarget };
  } else if (raw.schema === 1) {
    recordSchema = 1;
    check(raw.target === hostTarget,
      "This release record is for " + String(raw.target ?? "an unknown target") + ", but this machine is " + hostTarget +
      ". Download the " + hostTarget + " installer, record and archive for this machine; do not install another platform's package.");
    r = raw;
  } else {
    throw new Error("Unsupported release record schema " + String(raw.schema) + "; expected schema 1 (single target) or schema 2 (combined targets). Download a current trusted record.");
  }
  const shape = isLinux()
    ? matches(r.asset?.name, ASSET_TGZ) && r.launcher === "veltris" && r.runtime === "runtime/bun" && r.nativeWorker === "bin/veltris-core"
    : matches(r.asset?.name, ASSET_ZIP) && r.launcher === "veltris.cmd" && matches(r.runtime, /\.exe$/i) && matches(r.nativeWorker, /\.exe$/i);
  check(r.product === "veltris-studio" && r.target === hostTarget &&
    matches(r.version, RELEASE) && matches(r.engineRelease, RELEASE) && matches(r.manifestSha256, DIGEST) &&
    type(r.asset) && matches(r.asset.sha256, DIGEST) && number(r.asset.size, 1, CAP) && shape,
    "The release record does not match the " + hostTarget + " package schema" +
    (isLinux() ? " (expected a .tar.gz asset, launcher veltris, runtime runtime/bun, native worker bin/veltris-core)." : "."));
  relative(r.launcher);
  relative(r.runtime);
  relative(r.nativeWorker);
  if (r.executables !== undefined) {
    check(Array.isArray(r.executables) && r.executables.length >= 1 && r.executables.length <= FILES &&
      r.executables.every((e: unknown) => typeof e === "string"),
      "The release record executable list is invalid.");
    const seen = new Set<string>();
    for (const e of r.executables as string[]) {
      relative(e);
      check(!seen.has(keyOf(e)), "Duplicate executable in the release record: " + e);
      seen.add(keyOf(e));
    }
    if (isLinux()) {
      for (const required of [r.launcher, r.runtime, r.nativeWorker]) {
        check(seen.has(required), "The Linux executable list must include " + required + ".");
      }
    }
  }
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
function elf64(file: string) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(64);
    check(fs.readSync(fd, buf, 0, 64, 0) === 64 &&
      buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46,
      "Expected a Linux ELF file: " + file);
    // EI_CLASS=2 (64-bit), EI_DATA=1 (little-endian), EI_VERSION=1,
    // e_type EXEC(2)/DYN(3), e_machine=0x3E (x86-64).
    check(buf[4] === 2 && buf[5] === 1 && buf[6] === 1 &&
      [2, 3].includes(buf.readUInt16LE(16)) && buf.readUInt16LE(18) === 0x3e &&
      buf.readUInt32LE(20) === 1,
      "Expected an ELF64 x86-64 component: " + file);
  } finally { fs.closeSync(fd); }
}
function free(p: string, bytes: number) {
  const d = fs.statfsSync(p);
  check(d.bavail * d.bsize >= bytes + HEADROOM, "Not enough free disk space; free space or select a different install root.");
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
    const n = data.readUInt16LE(pos + 28), x = data.readUInt16LE(pos + 30), comment = data.readUInt16LE(pos + 32), disk = data.readUInt32LE(pos + 34);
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
    check(!used.has(keyOf(name)), "Duplicate archive name.");
    total += size;
    check(total <= CAP && size <= CAP && compressed <= CAP, "Archive exceeds the expansion limit.");
    used.set(keyOf(name), { name, dir, method, flags, crc, size, compressed, offset: local, nameBytes });
    pos += 46 + n + x + comment;
  }
  check(pos === end, "Unexpected data in the ZIP central directory.");
  const spans: [number, number][] = [];
  for (const [name, e] of used) {
    let i = name.lastIndexOf("/");
    while (i >= 0) {
      const parent = name.slice(0, i);
      check(!used.has(keyOf(parent)) || used.get(keyOf(parent))!.dir, "Archive file conflicts with a parent directory.");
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
function expandZip(zip: string, folder: string) {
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

// --- Linux .tar.gz: strict ustar subset, parsed here, never via system tar. ---
function tarField(data: Buffer, offset: number, length: number) {
  const raw = data.subarray(offset, offset + length);
  const nul = raw.indexOf(0);
  return utf8.decode(nul >= 0 ? raw.subarray(0, nul) : raw);
}
function tarOctal(data: Buffer, offset: number, length: number, label: string, emptyOk = false) {
  check(!(data[offset]! & 0x80), "Base-256 tar " + label + " fields are not allowed.");
  const text = tarField(data, offset, length).trim();
  if (!text && emptyOk) return 0;
  check(/^[0-7]+$/.test(text), "Malformed tar " + label + " field.");
  const value = parseInt(text, 8);
  check(Number.isSafeInteger(value), "Oversized tar " + label + " field.");
  return value;
}
function tarPlan(data: Buffer) {
  check(data.length >= 1024 && data.length % 512 === 0, "Incomplete tar archive (not a whole number of 512-byte blocks).");
  const used = new Map<string, TarEntry>();
  let pos = 0, total = 0, zeroBlocks = 0;
  while (pos + 512 <= data.length) {
    const head = data.subarray(pos, pos + 512);
    if (head.every(b => b === 0)) {
      zeroBlocks++;
      pos += 512;
      continue;
    }
    check(zeroBlocks === 0, "Tar data found after the end-of-archive blocks.");
    // Header checksum: sum of header bytes with the checksum field as spaces.
    const stored = tarOctal(data, pos + 148, 8, "checksum");
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += (i >= 148 && i < 156) ? 0x20 : head[i]!;
    check(sum === stored, "Tar header checksum mismatch at block " + (pos / 512) + ".");
    // ustar magic is "ustar\0" + version "00"; GNU tar writes "ustar " +
    // version " \0" and repurposes the prefix area, so the prefix field is
    // only honoured for true ustar headers. v7/pax/other variants rejected.
    const magic = data.subarray(pos + 257, pos + 265).toString("latin1");
    const ustar = magic === "ustar\0" + "00";
    check(ustar || magic === "ustar  \0",
      "Only ustar/GNU tar archives are accepted (no v7, pax or other variants).");
    const typeflag = String.fromCharCode(data[pos + 156]!);
    check(typeflag === "0" || typeflag === "\0" || typeflag === "5",
      "Tar entry type " + JSON.stringify(typeflag) + " is not allowed; only regular files and directories are accepted (no links, devices, FIFOs, pax headers or GNU long names).");
    const dir = typeflag === "5";
    check(tarField(data, pos + 157, 100) === "", "Tar link targets are not allowed.");
    check(tarOctal(data, pos + 329, 8, "device major", true) === 0 &&
      tarOctal(data, pos + 337, 8, "device minor", true) === 0,
      "Tar device entries are not allowed.");
    const mode = tarOctal(data, pos + 100, 8, "mode");
    check((mode & ~0o777) === 0, "Tar setuid/setgid/sticky modes are not allowed.");
    const size = tarOctal(data, pos + 124, 12, "size");
    check(size <= CAP && (!dir || size === 0), "Tar entry exceeds the expansion limit.");
    const prefix = ustar ? tarField(data, pos + 345, 155) : "";
    const leaf = tarField(data, pos, 100);
    const rawName = prefix ? prefix + "/" + leaf : leaf;
    check(!rawName.startsWith("/"), "Absolute tar paths are not allowed: " + rawName);
    const name = relative(dir && rawName.endsWith("/") ? rawName.slice(0, -1) : rawName);
    check(!used.has(name), "Duplicate tar archive name: " + name);
    check(used.size < FILES, "Tar archive exceeds the entry-count limit.");
    total += size;
    check(total <= CAP, "Archive exceeds the expansion limit.");
    const body = pos + 512;
    const padded = Math.ceil(size / 512) * 512;
    check(body + padded <= data.length, "Truncated tar entry: " + name);
    used.set(name, { name, dir, size, offset: body });
    pos = body + padded;
  }
  check(pos === data.length && zeroBlocks >= 2, "Tar archive lacks its two end-of-archive blocks.");
  check(used.size >= 2, "Tar archive has too few entries.");
  for (const name of used.keys()) {
    let i = name.lastIndexOf("/");
    while (i >= 0) {
      const parent = name.slice(0, i);
      check(!used.has(parent) || used.get(parent)!.dir, "Archive file conflicts with a parent directory.");
      i = parent.lastIndexOf("/");
    }
  }
  return { entries: [...used.values()], total };
}
function expandTarGz(archive: string, folder: string) {
  const compressed = fs.readFileSync(archive);
  let data: Buffer;
  try {
    data = gunzipSync(compressed, { maxOutputLength: TAR_CAP });
  } catch (e) {
    throw new Error("The .tar.gz asset is not a valid gzip stream within the expansion limit: " + (e as Error).message);
  }
  const plan = tarPlan(data);
  free(folder, plan.total);
  for (const e of plan.entries) {
    const dest = inside(folder, e.name);
    if (e.dir) {
      fs.mkdirSync(dest, { recursive: true, mode: 0o755 });
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o755 });
    // Archive modes are never trusted: files land 0644; verify() chmods the
    // pinned executable list to 0755 after hash verification.
    fs.writeFileSync(dest, data.subarray(e.offset, e.offset + e.size), { flag: "wx", mode: 0o644 });
  }
}
function verify(folder: string, r: JsonObject) {
  noLinks(folder);
  check(statMaybe(folder)?.isDirectory(),
    "The install path exists but is not a directory: " + folder + ". Move it aside and rerun; nothing was overwritten.");
  const file = inside(folder, "release-files.json");
  check(statMaybe(file)?.isFile(), "Installed release manifest is missing.");
  noLinks(file);
  check(hash(file) === r.manifestSha256.toLowerCase(), "Installed release manifest hash mismatch.");
  const manifest = readJson(file, 4194304);
  check(manifest.schema === 1 && Array.isArray(manifest.files) && manifest.files.length >= 3 && manifest.files.length <= FILES, "Invalid installed release manifest.");
  const expected = new Map<string, JsonObject>();
  const executables = new Set<string>();
  for (const e of manifest.files) {
    check(type(e) && typeof e.path === "string" && number(e.size, 0, CAP) && matches(e.sha256, DIGEST) &&
      (e.executable === undefined || typeof e.executable === "boolean"), "Invalid installed release-file record.");
    const name = keyOf(relative(e.path));
    check(name !== "release-files.json" && !expected.has(name), "Colliding installed release-file record.");
    expected.set(name, e);
    if (e.executable === true) executables.add(name);
  }
  for (const name of [r.launcher, r.runtime, r.nativeWorker]) {
    check(expected.has(keyOf(name)), "Required installed component not listed: " + name);
    executables.add(keyOf(name));
  }
  for (const name of (r.executables ?? []) as string[]) {
    check(expected.has(keyOf(name)), "Executable from the release record is not in the installed manifest: " + name);
    executables.add(keyOf(name));
  }
  if (manifest.executable !== undefined) {
    check(Array.isArray(manifest.executable) && manifest.executable.length >= 1 &&
      manifest.executable.length <= FILES && manifest.executable.every((e: unknown) => typeof e === "string"),
      "Invalid executable list in the installed release manifest.");
    const listed = new Set<string>();
    for (const name of manifest.executable as string[]) {
      relative(name);
      check(expected.has(keyOf(name)) && !listed.has(keyOf(name)),
        "Executable from the release manifest is not a listed file, or is duplicated: " + name);
      listed.add(keyOf(name));
      executables.add(keyOf(name));
    }
    if (isLinux()) {
      for (const required of [r.launcher, r.runtime, r.nativeWorker]) {
        check(listed.has(required), "The manifest executable list must include " + required + ".");
      }
    }
  }
  let total = fs.statSync(file).size;
  const found = new Set<string>();
  const queue = [folder];
  while (queue.length) {
    const dir = queue.pop()!;
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, f.name);
      check(!f.isSymbolicLink() && samePath(fs.realpathSync.native(absolute), absolute),
        isLinux() ? "Unexpected symlink in install." : "Unexpected reparse point in install.");
      if (f.isDirectory()) { queue.push(absolute); continue; }
      const key = keyOf(isLinux()
        ? path.relative(folder, absolute)
        : path.relative(folder, absolute).replaceAll("\\", "/"));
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
  if (isLinux()) {
    elf64(inside(folder, r.runtime));
    elf64(inside(folder, r.nativeWorker));
    const launcher = inside(folder, r.launcher);
    const fd = fs.openSync(launcher, "r");
    try {
      const buf = Buffer.alloc(64);
      const n = fs.readSync(fd, buf, 0, 64, 0);
      check(/^#!\/(?:bin\/sh|usr\/bin\/env sh)\n/.test(buf.subarray(0, n).toString("utf8")),
        "The Linux launcher must start with a #!/bin/sh shebang and LF line endings.");
    } finally { fs.closeSync(fd); }
    for (const name of executables) {
      try {
        fs.chmodSync(inside(folder, expected.get(name)!.path), 0o755);
      } catch (e) {
        throw new Error("Could not make " + name + " executable (" + (e as Error).message +
          "). Install and run as your standard user without sudo, in a per-user install root you own.");
      }
    }
  } else {
    pe64(inside(folder, r.runtime));
    pe64(inside(folder, r.nativeWorker));
  }
  return total;
}
function launch(folder: string, r: JsonObject, verb: "version" | "first", output: string | undefined, profile: string) {
  const launcher = inside(folder, r.launcher);
  let result;
  if (isLinux()) {
    try { fs.accessSync(launcher, fs.constants.X_OK); }
    catch { throw new Error("The launcher is not executable: " + launcher + ". Rerun the installer as your standard user (no sudo) to repair permissions."); }
    result = spawnSync(launcher,
      verb === "first" ? [verb, "--output", output!, "--profile", profile] : [verb],
      { cwd: folder, shell: false, encoding: "utf8", timeout: 120000, maxBuffer: 2 * 1024 * 1024 });
  } else {
    for (const p of [launcher, output ?? ""]) {
      check(!/[&|<>^%!()"\x00-\x1f]/.test(p), "Launcher paths cannot contain Windows command-shell metacharacters; spaces and Unicode are supported.");
    }
    const system = process.env.SystemRoot;
    check(system && /^[A-Z]:\\[^&|<>^%!()"\x00-\x1f]+$/i.test(system), "Cannot locate the normal Windows command host.");
    const cmd = path.join(system, "System32", "cmd.exe");
    const argumentsStr = '""' + launcher + '" ' + verb +
      (verb === "first" ? ' --output "' + output + '" --profile ' + profile : "") + '"';
    result = spawnSync(cmd, ["/d", "/s", "/c", argumentsStr], {
      cwd: folder, windowsHide: true, windowsVerbatimArguments: true, encoding: "utf8", timeout: 120000, maxBuffer: 2 * 1024 * 1024,
    });
  }
  if (result.stderr) process.stderr.write(result.stderr);
  check(!result.error && result.status === 0, "Launcher " + verb + " failed; inspect diagnostics for an unavailable runtime, " +
    (isLinux() ? "shared library" : "DLL") + " or worker. " + (result.error?.message ?? ""));
  const json: unknown = JSON.parse(result.stdout);
  check(type(json) && json.ok === true, "Launcher did not report success.");
  if (verb === "version") {
    check(json.version === r.engineRelease && json.native?.reachable === true, "The bundled native worker is unavailable or the engine release mismatched.");
  }
  return json;
}
function removeStage(p: string) {
  const s = statMaybe(p);
  if (!s) return;
  if (s.isSymbolicLink() || !s.isDirectory()) { fs.unlinkSync(p); return; }
  noLinks(p);
  fs.rmSync(p, { recursive: true });
}
function cleanupStage() {
  if (stage && versions && path.dirname(stage) === versions &&
    /^\.veltris-stage-[A-Za-z0-9]{6,32}$/.test(path.basename(stage))) {
    removeStage(stage);
  }
  stage = undefined;
}
// A previous run killed outright (power loss, SIGKILL, killed process) can
// leave its staging directory -- downloaded archive included -- behind,
// and each run removing only its own staging meant that leftover sat in
// versions/ forever. It is installer-owned scratch, never an installed
// version or a project, so the next run's recovery sweep removes it
// before starting: immediately when its recorded owner process is gone,
// otherwise once it is over an hour old (the backstop for staging left
// by older installers with no owner record, and for a recycled PID; one
// hour exceeds any single acquisition/extraction timeout this installer
// allows itself). A fresh stage with a live owner -- or no owner record
// yet, the window between a concurrent run creating it and recording
// its PID -- is left alone: deleting it mid-run breaks that install
// (independent QA). The sweep covers every installer's staging name
// shape (standalone 6, shell script 8, PowerShell 32 hex), so switching
// routes still recovers the other route's leftover, and it runs before
// the reuse check, so a rerun that only revalidates an existing install
// still leaves zero staging behind.
const STALE_STAGE_MS = 60 * 60 * 1000;
function stageOwnerPid(p: string): number | undefined {
  const marker = path.join(p, ".veltris-owner");
  const s = statMaybe(marker);
  if (!s || s.isSymbolicLink() || !s.isFile() || s.size > 32) return undefined;
  const text = fs.readFileSync(marker, "utf8").trim();
  if (!/^[0-9]+$/.test(text)) return undefined;
  const pid = Number(text);
  return pid > 1 ? pid : undefined;
}
function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); }
  catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
  if (isLinux()) {
    // A zombie owner is dead even though kill(pid, 0) still succeeds.
    try {
      const stat = fs.readFileSync("/proc/" + pid + "/stat", "utf8");
      if (stat.slice(stat.lastIndexOf(") ") + 2).startsWith("Z ")) return false;
    } catch { /* owner exited between the checks; age backstop applies */ }
  }
  return true;
}
function cleanupStaleStages() {
  for (const f of fs.readdirSync(versions!, { withFileTypes: true })) {
    if (!/^\.veltris-stage-[A-Za-z0-9]{6,32}$/.test(f.name)) continue;
    const p = path.join(versions!, f.name);
    try {
      const s = statMaybe(p);
      if (!s) continue;
      // Never touch another user's staging in a shared install root.
      if (isLinux() && typeof process.getuid === "function" && s.uid !== process.getuid()) continue;
      let remove = Date.now() - s.mtimeMs >= STALE_STAGE_MS;
      if (!remove && s.isDirectory() && !s.isSymbolicLink()) {
        const owner = stageOwnerPid(p);
        // Pre-existing staging claiming our PID cannot be ours (the
        // sweep runs before we create any staging): its owner is a dead
        // earlier process whose PID was recycled to us.
        if (owner !== undefined && (owner === process.pid || !pidAlive(owner))) remove = true;
      }
      if (remove) removeStage(p);
    } catch {
      process.stderr.write("Veltris installer: could not remove stale staging " + p +
        "; existing installs were not removed. Rerun to retry.\n");
    }
  }
}
const SIGNALS = process.platform === "linux"
  ? [["SIGHUP", 129], ["SIGINT", 130], ["SIGTERM", 143]] as const
  : [["SIGINT", 130], ["SIGTERM", 143]] as const;
for (const [signal, code] of SIGNALS) {
  process.on(signal, () => {
    try { cleanupStage(); } catch { /* best effort on the way out */ }
    process.exit(code);
  });
}
async function main() {
  const a = args(process.argv.slice(2));
  if (a["--help"]) {
    jsonLine({ schema: 1, ok: true, usage: "veltris-install --record <trusted.json> [--archive <local.zip|.tar.gz>] [--install-root <dir>] [--output <new-project-dir>] [--profile auto|cpu] [--skip-first]",
      targets: ["windows-x64", "linux-x64"],
      recordSchemas: [1, 2],
      defaultInstallRoot: { "windows-x64": "%LOCALAPPDATA%\\Veltris Studio", "linux-x64": "${XDG_DATA_HOME:-~/.local/share}/veltris-studio (per-user, no sudo)" } });
    return;
  }
  phase = "HOST";
  hostTarget = host();
  // Same refusal as the script installer: the compiled binary must not be
  // a sudo bypass around the per-user install policy (independent QA).
  if (isLinux() && typeof process.getuid === "function" && process.getuid() === 0) {
    throw new Error("Do not run the Veltris installer as root or with sudo. Run it as your standard user; it installs per-user under ~/.local/share/veltris-studio by default.");
  }
  phase = "RECORD";
  check(typeof a["--record"] === "string", "Pass --record with a trusted release JSON.");
  const recordPath = filePath(a["--record"]);
  noLinks(recordPath);
  const r = metadata(readJson(recordPath));
  const profile = a["--profile"] ?? "auto";
  check(profile === "auto" || profile === "cpu", "Use --profile auto or cpu.");
  elapsed("hostAndRecord");
  phase = "DESTINATION";
  let root: string;
  if (a["--install-root"]) {
    root = filePath(String(a["--install-root"]));
  } else if (isLinux()) {
    const dataHome = process.env.XDG_DATA_HOME;
    check(dataHome || process.env.HOME,
      "Specify a writable per-user installation root with --install-root (HOME is not set). No sudo is needed.");
    root = filePath(path.join(dataHome || path.join(process.env.HOME!, ".local", "share"), "veltris-studio"));
  } else {
    check(process.env.LOCALAPPDATA, "Specify a writable per-user installation root.");
    root = filePath(path.join(process.env.LOCALAPPDATA!, "Veltris Studio"));
  }
  versions = path.join(root, "versions");
  noLinks(versions);
  let project: string | undefined;
  if (!a["--skip-first"]) {
    project = filePath(String(a["--output"] ?? path.join(root, "Projects", "Lantern Isle " + new Date().toISOString().replace(/[:.]/g,"-") + " " + crypto.randomUUID().slice(0, 8))));
    const sep = isLinux() ? "/" : "\\";
    const v = keyOf(versions), p = keyOf(project), rootKey = keyOf(root);
    check(p !== v && !p.startsWith(v + sep) && p !== rootKey && !rootKey.startsWith(p.replace(/[/\\]$/,"") + sep), "Project and application versions must use separate folders.");
    noLinks(project);
    check(!statMaybe(project), "Choose a new project folder; existing projects are never overwritten.");
    fs.mkdirSync(path.dirname(project), { recursive: true });
  }
  fs.mkdirSync(versions, { recursive: true });
  cleanupStaleStages();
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
    fs.writeFileSync(path.join(stage, ".veltris-owner"), process.pid + "\n", { flag: "wx" });
    const archive = path.join(stage, isLinux() ? "asset.tar.gz" : "asset.zip");
    phase = "ACQUISITION";
    await acquire(r, archive, typeof a["--archive"] === "string" ? a["--archive"] : undefined);
    elapsed("acquisition");
    phase = "ASSET_VERIFICATION";
    check(fs.statSync(archive).size === r.asset.size && hash(archive) === r.asset.sha256.toLowerCase(),
      (isLinux() ? "Archive" : "ZIP") + " size or SHA-256 does not match the trusted record.");
    elapsed("archiveVerification");
    phase = "EXTRACTION";
    const payload = path.join(stage, "payload");
    fs.mkdirSync(payload);
    if (isLinux()) expandTarGz(archive, payload); else expandZip(archive, payload);
    elapsed("extraction");
    phase = "PAYLOAD_VERIFICATION";
    installedBytes = verify(payload, r);
    elapsed("installedVerification");
    phase = "LAUNCHER_HEALTH";
    health = launch(payload, r, "version", undefined, profile);
    elapsed("nativeHealth");
    phase = "ACTIVATION";
    check(!statMaybe(install), "Another install used this version path first; rerun to verify reuse.");
    fs.renameSync(payload, install); // same filesystem: atomic activation
    elapsed("activation");
  }
  let scene: JsonObject | null = null;
  if (project) {
    phase = "FIRST_SCENE";
    scene = launch(install, r, "first", project, profile);
    elapsed("firstScene");
  }
  jsonLine({ schema: 1, ok: true, recordSchema, version: r.version, engineRelease: r.engineRelease, target: r.target,
    reused, installPath: install, installedBytes, archiveSha256: r.asset.sha256, health, scene, timingsMs: times, totalMs: +(performance.now() - started).toFixed(2) });
}
try {
  await main();
} catch (error) {
  let message = error instanceof Error ? error.message : String(error);
  const code = (error as NodeJS.ErrnoException)?.code;
  if (isLinux() && (code === "EACCES" || code === "EPERM")) {
    message += " Run as your standard user without sudo and choose a writable per-user install root (default ~/.local/share/veltris-studio).";
  }
  process.stderr.write("Veltris installer [" + phase + "]: " + message + "\n");
  jsonLine({ schema: 1, ok: false, errorCode: phase, message, timingsMs: times });
  process.exitCode = 1;
} finally {
  try {
    cleanupStage();
  } catch { process.stderr.write("Could not remove the owned staging directory; no installed version was removed.\n"); }
}
