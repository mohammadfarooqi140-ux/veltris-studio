// Optional local, read-only glTF conformance check. Never resolve external URIs.
import { readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
import { createHash } from "node:crypto";

const input = process.argv[2];
if (!input || !input.toLowerCase().endsWith(".glb")) {
  throw new Error("Usage: bun --no-env-file geometry/check-glb.ts path/to/export.glb");
}
// This is an executable JS module. Only use an operator-trusted installation;
// never take the module path from project metadata, a model or a remote URL.
const modulePath = process.env.VELTRIS_VALIDATOR ??
  resolve(import.meta.dir, "../.toolchain/geometry-validator/package/index.js");
if (!isAbsolute(modulePath) || !statSync(modulePath, { throwIfNoEntry: false })?.isFile()) {
  throw new Error("Set VELTRIS_VALIDATOR to the absolute path of a trusted local gltf-validator index.js. See docs/setup.md.");
}
const validator = require(modulePath);
if (typeof validator.validateBytes !== "function") throw new Error("Expected the Khronos gltf-validator API.");
const bytes = readFileSync(resolve(input));
const report = await validator.validateBytes(new Uint8Array(bytes), {
  uri: basename(input),
  format: "glb",
  maxIssues: 128,
  externalResourceFunction: () => Promise.reject(new Error("External resources disabled")),
});
const sha256 = createHash("sha256").update(bytes).digest("hex");
console.log(JSON.stringify({ sha256, bytes: bytes.length, ...report }, null, 2));
if (report.issues.numErrors || report.issues.numWarnings) process.exitCode = 1;
