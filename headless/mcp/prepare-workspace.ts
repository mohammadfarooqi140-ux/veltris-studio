/**
 * Make a user-chosen MCP workspace runnable by the headless Engine.
 *
 * The Engine discovers its native worker inside its root (bin/veltris-core
 * or a build tree). A portable install keeps that worker in the install
 * directory, which must stay read-only, so the launcher copies the bundled
 * worker (and its shared libraries) into <workspace>/bin once. The copy is
 * hash-verified, never overwrites a differing file, and refuses symlinks:
 * a workspace that already contains a different veltris-core is an error,
 * not something to silently replace.
 */
import {chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {McpToolError} from './types';
import type {Workspace} from './workspace';

export const nativeWorkerName = process.platform === 'win32' ? 'veltris-core.exe' : 'veltris-core';

const CANDIDATES = ['.build/p3-native/release', 'core/target/release', 'target/release', 'core/target/debug', 'target/debug', 'bin'];

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function isPlainFile(path: string): boolean {
  // No nlink check: cargo hardlinks its release binary (nlink 2).
  const stat = lstatSync(path, {throwIfNoEntry: false});
  return !!stat && stat.isFile() && !stat.isSymbolicLink();
}

function sharedLibrary(name: string): boolean {
  return process.platform === 'win32'
    ? /^[A-Za-z0-9_.+-]+\.dll$/i.test(name)
    : /^[A-Za-z0-9_.+-]+\.so(\.\d+)*$/.test(name);
}

/**
 * Ensure the Engine can find a native worker under the workspace.
 * `sourceDirs` are trusted directories (install dir / source checkout)
 * searched in order for a bundled worker to copy from.
 */
export function ensureNativeWorker(
  workspace: Workspace,
  sourceDirs: string[],
  options: {verifyAgainstBundled?: boolean} = {},
): {worker: string; copied: boolean} {
  let sourceDir: string | undefined;
  for (const dir of sourceDirs) {
    for (const rel of [...CANDIDATES, '.']) {
      const candidate = join(dir, rel, nativeWorkerName);
      if (isPlainFile(candidate)) { sourceDir = join(dir, rel); break; }
    }
    if (sourceDir) break;
  }
  for (const rel of CANDIDATES) {
    const candidate = join(workspace.root, rel, nativeWorkerName);
    if (existsSync(candidate)) {
      if (!isPlainFile(candidate)) {
        throw new McpToolError('invalid_path', `Native worker at ${rel}/${nativeWorkerName} is not a regular file.`);
      }
      // Portable route: a stale or foreign worker left in the workspace
      // must not silently run in place of the bundled, verified one.
      if (options.verifyAgainstBundled && sourceDir) {
        const bundled = join(sourceDir, nativeWorkerName);
        if (candidate !== bundled && sha256(candidate) !== sha256(bundled)) {
          throw new McpToolError('invalid_path',
            `Workspace ${rel}/${nativeWorkerName} differs from the bundled worker; refusing to run it. ` +
            'Remove it or choose another workspace.');
        }
      }
      return {worker: candidate, copied: false};
    }
  }
  if (!sourceDir) {
    throw new McpToolError('core_not_built',
      'Bundled native worker (veltris-core) was not found. Verify and reinstall the portable package, or run setup in a source checkout.');
  }
  const binDir = join(workspace.root, 'bin');
  const existingBin = lstatSync(binDir, {throwIfNoEntry: false});
  if (existingBin && (!existingBin.isDirectory() || existingBin.isSymbolicLink())) {
    throw new McpToolError('invalid_path', 'Workspace bin/ exists but is not a plain directory; choose another workspace.');
  }
  if (!existingBin) mkdirSync(binDir);

  const names = [nativeWorkerName, ...readdirSync(sourceDir).filter(name => name !== nativeWorkerName && sharedLibrary(name))];
  for (const name of names) {
    const source = join(sourceDir, name);
    if (!isPlainFile(source)) continue;
    const destination = join(binDir, name);
    const sourceDigest = sha256(source); // hash each source file once per startup
    if (existsSync(destination)) {
      if (!isPlainFile(destination) || sha256(destination) !== sourceDigest) {
        throw new McpToolError('invalid_path',
          `Workspace bin/${name} already exists and differs from the bundled worker; refusing to overwrite it. Choose another workspace.`);
      }
      continue;
    }
    copyFileSync(source, destination, constants.COPYFILE_EXCL);
    if (process.platform !== 'win32' && name === nativeWorkerName) chmodSync(destination, 0o755);
    if (sha256(destination) !== sourceDigest) {
      throw new McpToolError('verification_failed', `Copied native worker bin/${name} failed hash verification.`);
    }
  }
  return {worker: join(binDir, nativeWorkerName), copied: true};
}
