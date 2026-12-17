import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const repo = resolve(import.meta.dir, "..");
const read = (path: string) => readFileSync(resolve(repo, path), "utf8");
const info = () => JSON.parse(read("docs/portable-quick-start.json"));

test("the portable instructions use the same one-prompt wording and link the published prerelease", () => {
  const contract = info();
  const readme = read("README.md").split("## One prompt. Your first 3D world.")[1]?.split("## Gallery")[0];
  const docs = read("docs/portable-quick-start.md");
  const block = (text: string | undefined) => text?.match(/(?:~~~text|```text)\r?\n([^\r\n]+)\r?\n(?:~~~|```)/)?.[1];
  expect(block(readme)).toBe(contract.visitorPrompt);
  expect(block(docs)).toBe(contract.visitorPrompt);
  expect(contract.status).toBe("public-alpha-prerelease");
  expect(contract.target).toBe("windows-x64");
  expect(contract.publicPortableDownloadVerified).toBe(true);
  expect(contract.independentInstallTestVerified).toBe(true);
  expect(contract.independentInstallTest.scope).toBe("isolated-profile");
  expect(contract.independentInstallTest.pristineCleanMachine).toBe(false);
  expect(readme).toContain("isolated Windows profile");
  expect(readme).toContain("not a pristine clean-machine test");
  expect(docs).toContain("isolated Windows profile");
  expect(docs).toContain("not a pristine clean-machine test");
  expect(docs).toContain("veltris-p1-*");
  expect([readme, docs].join("\n")).not.toContain("has not yet been run");
  expect(contract.release.publicAssetUrl).toBe("https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.1-p1rc1");
  expect(contract.release.assets.installer.url).toBe("https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.1-p1rc1/veltris-install-0.1.0-alpha.1-p1rc1-windows-x64.exe");
  expect(contract.release.assets.installer.sha256).toBe("48ac78e660555440ea478430868c2ee02e0ef33320d427117fa41f059b575919");
  expect(contract.release.assets.archive.url).toBe("https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.1-p1rc1/veltris-studio-0.1.0-alpha.1-p1rc1-windows-x64.zip");
  expect(contract.release.assets.archive.sha256).toBe("cb748d2f2d51625e6c6576eec569ccb66d195b575c97590249f86a8c6245fc25");
  expect(docs).toContain("https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.1-p1rc1/veltris-install-0.1.0-alpha.1-p1rc1-windows-x64.exe");
  expect(readme).toContain("https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.1-p1rc1");
  expect([readme, docs, JSON.stringify(contract)].join("\n")).not.toMatch(/[A-Z]:\\(?:Users|Veltris)/i);
});

test("the documented launcher and guarded installer paths are consistent", () => {
  const contract = info();
  const docs = read("docs/portable-quick-start.md");
  expect(contract.launch.file).toBe("veltris.cmd");
  expect(contract.launch.first[0]).toBe("first");
  expect(contract.launch.edit[0]).toBe("edit");
  expect(contract.launch.outputs.length).toBe(4);
  expect(contract.bootstrap.kind).toBe("compiled-windows-x64");
  for (const name of ["--record", "--archive", "--install-root", "--output"]) {
    expect(contract.bootstrap.arguments).toContain(name);
    expect(docs).toContain(name);
  }
});

