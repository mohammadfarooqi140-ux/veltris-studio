/* SPDX-License-Identifier: Apache-2.0 */
/*
 * Stamping for the lightweight script installers
 * (tools/install-portable.ps1 / tools/install-portable.sh).
 *
 * The checkout copies carry literal __VELTRIS_PIN_*__ tokens and refuse
 * to run without a maintainer-supplied record. At release time
 * finalize-portable.ts stamps one platform script with the exact
 * version, archive name/size/SHA-256, manifest SHA-256 and pinned HTTPS
 * download URL, writes it beside the archive and standalone installer,
 * and records its size/SHA-256 in portable-release.json (so the script
 * itself is covered by SHA256SUMS.txt at publish time). The stamped
 * script is the preferred agent route: it downloads only the archive,
 * verifies it against the pins before extracting or executing anything,
 * and activates atomically. The standalone installer binary is retained
 * unchanged for offline use.
 */

export type ScriptInstallerRecord = {
  version: string;
  engineRelease: string;
  target: "windows-x64" | "linux-x64";
  manifestSha256: string;
  asset: { name: string; size: number; sha256: string };
};

export const PIN_TOKENS = [
  "__VELTRIS_PIN_VERSION__",
  "__VELTRIS_PIN_ENGINE_RELEASE__",
  "__VELTRIS_PIN_ASSET_NAME__",
  "__VELTRIS_PIN_ASSET_SIZE__",
  "__VELTRIS_PIN_ASSET_SHA256__",
  "__VELTRIS_PIN_MANIFEST_SHA256__",
  "__VELTRIS_PIN_ASSET_URL__",
] as const;

const RELEASE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,59})?$/;
const DIGEST = /^[a-f0-9]{64}$/;

export function scriptInstallerName(record: ScriptInstallerRecord): string {
  return (
    "veltris-install-" + record.version + "-" + record.target +
    (record.target === "windows-x64" ? ".ps1" : ".sh")
  );
}

export function pinnedAssetUrl(record: ScriptInstallerRecord): string {
  return (
    "https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v" +
    record.version + "/" + record.asset.name
  );
}

/**
 * Stamp a checkout script template with one release's pins.
 * Fails closed on any malformed pin, a template missing a token, or a
 * token surviving substitution -- a partially stamped script must never
 * ship, because the scripts treat leftover tokens as "unstamped".
 */
export function stampScriptInstaller(
  template: string,
  record: ScriptInstallerRecord,
): string {
  const extension = record.target === "windows-x64" ? ".zip" : ".tar.gz";
  if (
    !RELEASE.test(record.version) ||
    !RELEASE.test(record.engineRelease) ||
    !DIGEST.test(record.manifestSha256) ||
    !DIGEST.test(record.asset.sha256) ||
    !Number.isSafeInteger(record.asset.size) ||
    record.asset.size <= 0 ||
    record.asset.size > 512 * 1024 * 1024 ||
    record.asset.name !==
      "veltris-studio-" + record.version + "-" + record.target + extension
  ) {
    throw Error("Refusing to stamp a script installer from a malformed record.");
  }
  const values: Record<string, string> = {
    __VELTRIS_PIN_VERSION__: record.version,
    __VELTRIS_PIN_ENGINE_RELEASE__: record.engineRelease,
    __VELTRIS_PIN_ASSET_NAME__: record.asset.name,
    __VELTRIS_PIN_ASSET_SIZE__: String(record.asset.size),
    __VELTRIS_PIN_ASSET_SHA256__: record.asset.sha256,
    __VELTRIS_PIN_MANIFEST_SHA256__: record.manifestSha256,
    __VELTRIS_PIN_ASSET_URL__: pinnedAssetUrl(record),
  };
  let stamped = template;
  for (const token of PIN_TOKENS) {
    if (!stamped.includes(token)) {
      throw Error("Script installer template is missing pin token " + token + ".");
    }
    stamped = stamped.split(token).join(values[token]!);
  }
  // Exact tokens only: the scripts legitimately keep a "__VELTRIS_PIN_*"
  // pattern to detect their own unstamped state.
  if (PIN_TOKENS.some((token) => stamped.includes(token))) {
    throw Error("Script installer still contains an unstamped pin token.");
  }
  return stamped;
}
