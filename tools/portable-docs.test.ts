import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const repo = resolve(import.meta.dir, "..");
const read = (path: string) => readFileSync(resolve(repo, path), "utf8");
const info = () => JSON.parse(read("docs/portable-quick-start.json"));

test("the portable instructions use the same one-prompt wording and do not imply publication", () => {
  const contract = info();
  const readme = read("README.md").split("## One prompt to your first scene")[1]?.split("## Quick start")[0];
  const docs = read("docs/portable-quick-start.md");
  const block = (text: string | undefined) => text?.match(/~~~text\r?\n([^\r\n]+)\r?\n~~~/)?.[1];
  expect(block(readme)).toBe(contract.visitorPrompt);
  expect(block(docs)).toBe(contract.visitorPrompt);
  expect(contract.status).toBe("local-release-candidate");
  expect(contract.target).toBe("windows-x64");
  expect(contract.publicPortableDownloadVerified).toBe(false);
  expect(contract.fixture.publicAssetUrl).toBeNull();
  expect(docs).not.toMatch(/github\.com\/[^\s<>]+\/releases\/download\//);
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

