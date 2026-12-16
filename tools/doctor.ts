/**
 * Read-only local preflight. Presence checks only: never installs, compiles,
 * runs a discovered executable, loads a plug-in or reads personal configuration.
 */
import { statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const file = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const local = (rel: string) => file(join(root, rel));
const ext = process.platform === "win32" ? ".exe" : "";
const validator = process.env.VELTRIS_VALIDATOR ??
  join(root, ".toolchain", "geometry-validator", "package", "index.js");
const required = {
  three: local("node_modules/three/package.json"),
  coreRelease: local("core/target/release/veltris-core" + ext),
};
const optional = {
  cargoOnPath: Boolean(Bun.which("cargo")),
  rustcOnPath: Boolean(Bun.which("rustc")),
  typecheck: local("node_modules/typescript/bin/tsc"),
  ray: local("render04/target/release/veltris-ray" + ext),
  validator: isAbsolute(validator) && file(validator),
  ffmpegOnPath: Boolean(Bun.which("ffmpeg")),
  ffprobeOnPath: Boolean(Bun.which("ffprobe")),
};
const warnings: string[] = [];
if (local(".build/p3-native/release/veltris-core" + ext)) {
  warnings.push("A legacy native build takes precedence. Use a fresh checkout before verifying the release.");
}
const ready = Object.values(required).every(Boolean) && warnings.length === 0;
console.log(JSON.stringify({
  platform: process.platform, arch: process.arch, bun: Bun.version, required, optional, warnings,
  next: ready ? "bun --no-env-file headless/cli.ts version" : "Check the clean build steps in docs/setup.md.",
}, null, 2));
if (!ready) process.exitCode = 1;
