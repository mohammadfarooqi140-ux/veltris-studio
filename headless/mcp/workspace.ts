/**
 * Workspace-restricted file access for MCP tools and resources.
 *
 * Every path a tool touches must come from here. Rules:
 *  - The workspace root is canonicalized once (realpath) at startup.
 *  - Tool-supplied paths are workspace-relative only: absolute paths, drive
 *    letters, NUL/control characters and ".." segments are rejected before
 *    any filesystem access.
 *  - Each existing path component is checked with lstat: symlinks anywhere
 *    in the chain are rejected, so a planted link cannot redirect a read or
 *    write outside the workspace. Files must be regular, single-link files.
 *  - No shell, no eval, no subprocess is reachable through this API.
 *
 * The engine's own Store (app/guard.ts) applies the same discipline to
 * projects/ and exports/; this class covers everything else a tool or
 * resource provider needs (reading a saved project for a resource, checking
 * an export receipt, and so on).
 */
import {existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {McpToolError} from './types';

export const MAX_RESOURCE_BYTES = 8 * 1024 * 1024;

function invalid(message: string): never {
  throw new McpToolError('invalid_path', message);
}

export class Workspace {
  readonly root: string;

  constructor(root: string) {
    let canonical: string;
    try {
      canonical = realpathSync(root);
    } catch {
      invalid('Workspace does not exist: ' + root);
    }
    const stat = lstatSync(canonical!);
    if (!stat.isDirectory()) invalid('Workspace is not a directory: ' + root);
    this.root = canonical!;
  }

  /**
   * Resolve a workspace-relative path, rejecting traversal and symlinks.
   * With mustExist (default) every component must exist; without it, the
   * deepest existing ancestor is checked and the remainder must be plain
   * names (for outputs a tool is about to create through the engine).
   */
  resolveInside(relPath: string, options: {mustExist?: boolean} = {}): string {
    const mustExist = options.mustExist ?? true;
    if (typeof relPath !== 'string' || !relPath || relPath.length > 1024) invalid('Path must be a non-empty workspace-relative string.');
    if (/[\0-\x1f\x7f]/.test(relPath)) invalid('Path contains control characters.');
    if (isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath) || relPath.startsWith('\\\\')) {
      invalid('Absolute paths are not accepted; use a workspace-relative path.');
    }
    const parts = relPath.split(/[\\/]+/).filter(p => p !== '' && p !== '.');
    if (!parts.length) invalid('Path must name something inside the workspace.');
    for (const part of parts) {
      if (part === '..') invalid('Path traversal ("..") is not accepted.');
    }
    const target = resolve(this.root, ...parts);
    const rel = relative(this.root, target);
    if (!rel || isAbsolute(rel) || rel.split(sep).includes('..')) invalid('Path escapes the workspace.');

    // Walk existing components: no symlink may appear anywhere in the chain.
    let current = this.root;
    for (let i = 0; i < parts.length; i++) {
      current = join(current, parts[i]!);
      const stat = lstatSync(current, {throwIfNoEntry: false});
      if (!stat) {
        if (mustExist) throw new McpToolError('not_found', 'No such workspace path: ' + parts.join('/'));
        break;
      }
      if (stat.isSymbolicLink()) invalid('Symlinks are not followed inside the workspace: ' + parts.slice(0, i + 1).join('/'));
      if (i < parts.length - 1 && !stat.isDirectory()) invalid('Path component is not a directory: ' + parts[i]);
      if (realpathSync(current) !== current) invalid('Path redirects outside its workspace location: ' + parts.join('/'));
    }
    return target;
  }

  /** Read a regular workspace file (bounded), rejecting links and devices. */
  readFile(relPath: string, maxBytes = MAX_RESOURCE_BYTES): Buffer {
    const target = this.resolveInside(relPath);
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) {
      invalid('Expected a regular single-link workspace file: ' + relPath);
    }
    if (stat.size > maxBytes) {
      throw new McpToolError('result_limit', `File is ${stat.size} bytes; the limit for this read is ${maxBytes} bytes.`);
    }
    return readFileSync(target);
  }

  exists(relPath: string): boolean {
    try {
      return existsSync(this.resolveInside(relPath, {mustExist: false}));
    } catch {
      return false;
    }
  }

  /** List one workspace directory (names only, links marked, never followed). */
  list(relPath: string): {name: string; kind: 'file' | 'directory' | 'symlink' | 'other'; bytes?: number}[] {
    const target = this.resolveInside(relPath);
    if (!statSync(target).isDirectory()) invalid('Not a workspace directory: ' + relPath);
    return readdirSync(target, {withFileTypes: true})
      .map(entry => {
        if (entry.isSymbolicLink()) return {name: entry.name, kind: 'symlink' as const};
        if (entry.isDirectory()) return {name: entry.name, kind: 'directory' as const};
        if (entry.isFile()) {
          let bytes: number | undefined;
          try { bytes = lstatSync(join(target, entry.name)).size; } catch { /* raced removal */ }
          return {name: entry.name, kind: 'file' as const, bytes};
        }
        return {name: entry.name, kind: 'other' as const};
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'en'));
  }

  /**
   * Write a NEW workspace file (parent directories are created plain).
   * Never overwrites: an existing target is an `exists` error, so tool
   * outputs cannot clobber user work. Returns a relative-path receipt.
   */
  writeNewFile(relPath: string, data: string | Uint8Array): {file: string; bytes: number; sha256: string} {
    const target = this.resolveInside(relPath, {mustExist: false});
    const parent = dirname(target);
    mkdirSync(parent, {recursive: true});
    // Re-verify the parent chain after creation: no symlink may redirect
    // the write outside the workspace.
    const parentRel = relative(this.root, parent).split(sep).join('/');
    if (parentRel && parentRel !== '.') this.resolveInside(parentRel);
    if (realpathSync(parent) !== parent) invalid('Output directory redirects outside the workspace: ' + relPath);
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    try {
      writeFileSync(target, bytes, {flag: 'wx'});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new McpToolError('exists', 'Output already exists and is never overwritten: ' + relPath + '. Choose a new output_name.');
      }
      throw error;
    }
    return {
      file: relPath.split(/[\\/]+/).join('/'),
      bytes: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }

  /** Workspace-relative display path for receipts (never an absolute path). */
  display(absolutePath: string): string {
    const rel = relative(this.root, absolutePath);
    if (!rel || isAbsolute(rel) || rel.split(sep).includes('..')) invalid('Path is outside the workspace.');
    return rel.split(sep).join('/');
  }
}
