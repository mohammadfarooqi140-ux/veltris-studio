import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const repo = resolve(import.meta.dir, "..");
const read = (path: string) => readFileSync(resolve(repo, path), "utf8");
const info = () => JSON.parse(read("docs/portable-quick-start.json"));

// The published portable prerelease is v0.1.0-alpha.2 (Windows x64 +
// Ubuntu 24.04 x64, schema-2 machine entry). The alpha.1-p1rc1 wording
// this test used to pin was superseded when alpha.2 published; the
// alpha.5 candidate is unreleased and must not appear here as a download
// until its assets, sizes and hashes are recorded and verified.
test("the portable instructions use the same one-prompt wording and link the published prerelease", () => {
  const contract = info();
  const readmeFull = read("README.md");
  const readme = readmeFull.split("## One prompt. Your first 3D world.")[1]?.split("## Gallery")[0];
  const docs = read("docs/portable-quick-start.md");
  const block = (text: string | undefined) => text?.match(/(?:~~~text|```text)\r?\n([^\r\n]+)\r?\n(?:~~~|```)/)?.[1];
  expect(block(readme)).toBe(contract.visitorPrompt);
  expect(block(docs)).toBe(contract.visitorPrompt);
  expect(contract.schema).toBe(2);
  expect(contract.status).toBe("public-alpha-prerelease");
  expect(contract.platformDetection.supportedTargets).toEqual(["windows-x64", "linux-x64"]);
  for (const target of ["windows-x64", "linux-x64"]) {
    const entry = contract.targets[target];
    expect(entry.target).toBe(target);
    expect(entry.status).toBe("published");
    expect(entry.published).toBe(true);
    expect(entry.publicPortableDownloadVerified).toBe(true);
    expect(entry.releaseIdentity.version).toBe("0.1.0-alpha.2");
    expect(entry.release.tag).toBe("v0.1.0-alpha.2");
    expect(entry.release.publicAssetUrl).toBe("https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.2");
    for (const asset of ["installer", "archive"]) {
      expect(entry.release.assets[asset].url).toContain("/releases/download/v0.1.0-alpha.2/");
      expect(entry.release.assets[asset].sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(docs).toContain(entry.release.assets[asset].url);
      expect(docs).toContain(entry.release.assets[asset].sha256);
    }
  }
  const windows = contract.targets["windows-x64"];
  expect(windows.independentInstallTestVerified).toBe(true);
  expect(windows.independentInstallTest.scope).toBe("isolated-profile");
  expect(windows.independentInstallTest.pristineCleanMachine).toBe(false);
  expect(readmeFull).toContain("isolated Windows profile");
  expect(readmeFull).toContain("not a pristine clean-machine test");
  expect(docs).toContain("isolated Windows profile");
  expect(docs).toContain("not a pristine clean-machine test");
  expect(readme).toContain("https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.2");
  expect([readmeFull, docs, JSON.stringify(contract)].join("\n")).not.toMatch(/[A-Z]:\\(?:Users|Veltris)/i);
});

test("the documented launcher and guarded installer paths are consistent", () => {
  const contract = info();
  const docs = read("docs/portable-quick-start.md");
  for (const [target, launcher] of [["windows-x64", "veltris.cmd"], ["linux-x64", "veltris"]] as const) {
    const entry = contract.targets[target];
    expect(entry.launch.file).toBe(launcher);
    expect(entry.launch.first[0]).toBe("first");
    expect(entry.launch.edit[0]).toBe("edit");
    expect(entry.launch.outputs.length).toBe(4);
    for (const name of ["--record", "--archive", "--install-root", "--output"]) {
      expect(entry.bootstrap.arguments).toContain(name);
      expect(docs).toContain(name);
    }
  }
  expect(contract.targets["windows-x64"].bootstrap.kind).toBe("compiled-windows-x64");
  expect(contract.targets["linux-x64"].bootstrap.kind).toBe("compiled-linux-x64");
});

test("windows script route documents Restricted-policy detection and the standalone alternative, never a bypass", () => {
  const docs = read("docs/portable-quick-start.md");
  const contract = info();
  const detection = contract.targets["windows-x64"].scriptRouteDetection;
  expect(detection.detectFirst).toEqual(["Get-ExecutionPolicy -List", "Get-ExecutionPolicy"]);
  expect(detection.blockedEffectivePolicies).toEqual(["Restricted", "AllSigned"]);
  expect(detection.alternative).toContain("standalone installer");
  expect(docs).toContain("Get-ExecutionPolicy -List");
  expect(docs).toContain("Restricted");
  expect(docs).toContain("Standalone installer");
  // Detection/alternative only: no instruction may weaken host policy.
  for (const text of [docs, JSON.stringify(detection), read("tools/install-portable.ps1")]) {
    expect(text).not.toMatch(/Set-ExecutionPolicy|Unblock-File|-ExecutionPolicy\s+(Bypass|Unrestricted|RemoteSigned)/i);
  }
});
