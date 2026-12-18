/**
 * Platform descriptor for the Veltris portable package.
 *
 * One descriptor per supported target. `launcher` is the command name at the
 * package root; `runtime` and `nativeWorker` are package-relative paths using
 * forward slashes on both platforms (join them onto the package root with
 * node:path). `nativeName` is the worker's file name inside `bin/`.
 */
export type PortableTarget = 'windows-x64' | 'linux-x64';

export interface PortablePlatform {
  target: PortableTarget;
  platform: 'win32' | 'linux';
  arch: 'x64';
  launcher: string;
  runtime: string;
  nativeWorker: string;
  nativeName: string;
  sharedLibExtension: '.dll' | '.so';
  archiveExtension: '.zip' | '.tar.gz';
}

const descriptors: Record<PortableTarget, PortablePlatform> = {
  'windows-x64': {
    target: 'windows-x64',
    platform: 'win32',
    arch: 'x64',
    launcher: 'veltris.cmd',
    runtime: 'runtime/bun.exe',
    nativeWorker: 'bin/veltris-core.exe',
    nativeName: 'veltris-core.exe',
    sharedLibExtension: '.dll',
    archiveExtension: '.zip',
  },
  'linux-x64': {
    target: 'linux-x64',
    platform: 'linux',
    arch: 'x64',
    launcher: 'veltris',
    runtime: 'runtime/bun',
    nativeWorker: 'bin/veltris-core',
    nativeName: 'veltris-core',
    sharedLibExtension: '.so',
    archiveExtension: '.tar.gz',
  },
};

/** Descriptor for the given system, or null when the portable package does not support it. */
export function portablePlatform(
  platform: string = process.platform,
  arch: string = process.arch,
): PortablePlatform | null {
  if (arch !== 'x64') return null;
  if (platform === 'win32') return { ...descriptors['windows-x64'] };
  if (platform === 'linux') return { ...descriptors['linux-x64'] };
  return null;
}

/** Descriptor for the given system; throws an actionable error when unsupported. */
export function requirePortablePlatform(
  platform: string = process.platform,
  arch: string = process.arch,
): PortablePlatform {
  const descriptor = portablePlatform(platform, arch);
  if (!descriptor) {
    throw new Error(
      'Unsupported system: ' + platform + ' ' + arch + '. ' +
      'The Veltris portable package supports Windows x64 and Linux x64 only; ' +
      'macOS and ARM systems are not supported, and the portable package has no source-build fallback. ' +
      'Download the windows-x64 or linux-x64 portable package that matches your system.',
    );
  }
  return descriptor;
}
