/**
 * Local source setup. No service, global install, driver change, or automatic render.
 * Run in a fresh trusted checkout: bun --no-env-file run setup --help
 */
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import pkg from "../package.json" with { type: "json" };

const root = resolve(import.meta.dir, "..");
const bin = process.platform === "win32" ? ".exe" : "";
const core = "core/target/release/veltris-core" + bin;
const ray = "render04/target/release/veltris-ray" + bin;
const help = [
  "Veltris Studio v" + pkg.version + " | local source setup",
  "  bun --no-env-file run setup [--offline] [--with-ray]",
  "  bun --no-env-file run setup --check [--offline] [--with-ray]",
  "  bun --no-env-file run setup --verify-only [--with-ray]",
  "",
  "Default: install locked packages, compile the core (including geometry),",
  "run the local doctor, verify the CLI and create, edit, reopen and export a paperweight.",
  "Use a trusted writable source directory. Setup may fetch locked dependencies.",
  "--offline      Require cached Bun packages and Cargo crates; install tools first.",
  "--with-ray     Also build or check the optional native CPU ray backend.",
  "--check        Check inputs and tool presence only. No builds, installs or exports.",
  "--verify-only  Skip installs and builds. Use trusted local binaries; writes a fresh example.",
].join("\n");

export function options(args: string[]) {
  const flags = new Set(args);
  for (const flag of args) {
    if (!["--help", "--check", "--offline", "--with-ray", "--verify-only"].includes(flag))
      throw new Error("Unknown option. Use --help to see supported flags.");
  }
  const check = flags.has("--check"), verify = flags.has("--verify-only");
  if (check && verify) throw new Error("Choose --check or --verify-only, not both.");
  return { help: flags.has("--help"), check, verify, offline: flags.has("--offline"), ray: flags.has("--with-ray") };
}

type Options = ReturnType<typeof options>;
const isFile = (file: string) => statSync(resolve(root, file), { throwIfNoEntry: false })?.isFile() ?? false;

export function prerequisites(opts: Options, file = isFile, tool = (name: string) => !!Bun.which(name)) {
  const missing: string[] = [];
  const required = ["package.json", "tools/doctor.ts", "examples/first-scene.ts", "headless/cli.ts"];
  if (opts.verify) {
    required.push(core, "node_modules/three/package.json");
    if (opts.ray) required.push(ray);
  } else {
    required.push("bun.lock", "core/Cargo.toml", "core/Cargo.lock", "geometry/Cargo.toml");
    if (opts.ray) required.push("render04/Cargo.toml", "render04/Cargo.lock");
    for (const t of ["cargo", "rustc"]) {
      if (!tool(t)) missing.push(t + " is not on PATH. Install Rust and its native linker for your platform, then reopen the shell.");
    }
  }
  for (const path of required) if (!file(path)) missing.push("Missing " + path + ". " +
    (opts.verify ? "Run setup without --verify-only in a complete checkout." : "Extract the complete source tree."));
  if (file(".build/p3-native/release/veltris-core" + bin))
    missing.push("A legacy core shadows the release executable. Use a fresh source directory.");
  return missing;
}

export function buildSteps(opts: Options) {
  const mode = opts.offline ? ["--offline"] : [];
  const cargo = (dir: string) => ["build", ...mode, "--release", "--locked", "--manifest-path",
    dir + "/Cargo.toml", "--target-dir", dir + "/target"];
  return {
    install: ["--no-env-file", "install", ...mode, "--frozen-lockfile", "--ignore-scripts"],
    core: cargo("core"),
    ray: opts.ray ? cargo("render04") : undefined,
  };
}

export function checkVersion(text: string) {
  const v = JSON.parse(text);
  if (!v.ok || v.result?.release !== pkg.version || v.result.tag !== "v" + pkg.version ||
      v.result.protocol !== "veltris.headless/1" || v.result.project !== 6 ||
      v.result.native?.engine !== "veltris-core" || v.result.native.schema_version !== 1)
    throw new Error("Unexpected product, compatibility level or native worker. Rebuild in a clean checkout.");
  return v.result;
}

function run(label: string, executable: string, args: string[], hint: string, capture = false) {
  console.log("\n> " + label);
  const start = performance.now();
  const child = Bun.spawnSync([executable, ...args], {
    cwd: root, stdin: "ignore", stdout: capture ? "pipe" : "inherit", stderr: "inherit", windowsHide: true,
    env: { ...process.env, RUSTUP_AUTO_INSTALL: "0" },
  });
  if (!child.success) throw new Error(label + " failed (exit " + child.exitCode + "). " + hint);
  console.log("  OK (" + ((performance.now() - start) / 1000).toFixed(2) + " s)");
  return child.stdout?.toString() ?? "";
}

function main(args: string[]) {
  const opts = options(args);
  if (opts.help) return console.log(help);
  console.log("Veltris Studio v" + pkg.version + " | Bun " + Bun.version + " | " + process.platform + " " + process.arch);
  const problems = prerequisites(opts);
  if (problems.length) throw new Error(problems.join("\n"));
  const bun = process.execPath;
  if (opts.offline && !opts.verify) {
    const hint = "Use a Bun release with offline install support (tested: 1.4.5).";
    if (!/^\s*--offline\s/m.test(run("Check Bun offline support", bun, ["--no-env-file", "install", "--help"], hint, true)))
      throw new Error(hint);
  }
  if (opts.check)
    return console.log("Required files, cargo and rustc found. This does not test the linker, caches or compilation.");
  if (!opts.verify) {
    const cargo = Bun.which("cargo")!;
    const hint = "Check the active Rust toolchain and native linker. See docs/setup.md.";
    run("Check Rust compiler", Bun.which("rustc")!, ["-vV"], hint);
    run("Check Cargo", cargo, ["--version"], hint);
    const steps = buildSteps(opts);
    const cache = opts.offline ? " Offline mode requires an existing complete dependency cache." : "";
    run("Install locked Bun dependencies", bun, steps.install, "Check bun.lock and package availability." + cache);
    run("Compile native core and geometry", cargo, steps.core, hint + cache);
    if (steps.ray) run("Compile CPU ray backend", cargo, steps.ray, hint + cache);
  }
  const invoke = ["--no-env-file", "--no-install"];
  const hint = "Check the target paths and dependencies in docs/setup.md.";
  if (opts.ray && !existsSync(resolve(root, ray))) throw new Error("Missing " + ray + ". " + hint);
  run("Inspect installation", bun, [...invoke, "tools/doctor.ts"], hint);
  const v = checkVersion(run("Verify product and native worker", bun, [...invoke, "headless/cli.ts", "version"], hint, true));
  console.log("  " + v.product + " " + v.tag + " | " + v.protocol + " | native " + v.native.version);
  run("Create, revise, save, reopen and export", bun, [...invoke, "examples/first-scene.ts"],
    "Use a fresh writable source tree. See docs/troubleshooting.md.");
  console.log("\nReady. Keep the .veltris.json master; the .glb is for interchange. Both paths are printed above.");
}

if (import.meta.main) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error("\nSetup stopped: " + (error instanceof Error ? error.message : "unexpected error") +
      "\nSee docs/setup.md or run bun --no-env-file run setup --help.");
    process.exitCode = 1;
  }
}
