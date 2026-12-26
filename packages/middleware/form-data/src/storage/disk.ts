import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { Errors } from '../errors.js';
import type { FileInfo, StorageResult, StorageStrategy } from '../types.js';
import { HANDLE_BUFFER } from './memory.js';

export interface DiskStorageOptions {
  dest: string;
  filename?: (info: FileInfo) => string;
}

export class DiskStorage implements StorageStrategy {
  private readonly dest: string;
  private readonly destPrefix: string;
  private readonly filenameFn: (info: FileInfo) => string;
  private readonly hasCustomFilename: boolean;
  private dirCreated = false;

  constructor(options: DiskStorageOptions) {
    this.dest = resolve(options.dest);
    this.destPrefix = this.dest.endsWith(sep) ? this.dest : `${this.dest}${sep}`;
    this.hasCustomFilename = options.filename !== undefined;
    this.filenameFn = options.filename ?? ((info) => DiskStorage.defaultFilename(info));
  }

  private openFlags(): number {
    return (
      fsConstants.O_WRONLY |
      fsConstants.O_CREAT |
      (fsConstants.O_NOFOLLOW | 0) |
      (this.hasCustomFilename ? fsConstants.O_TRUNC : fsConstants.O_EXCL)
    );
  }

  private async resolveSafeTargetPath(info: FileInfo): Promise<string> {
    const filename = this.filenameFn(info);
    const resolved = resolve(this.dest, filename);
    if (resolved === this.dest || !resolved.startsWith(this.destPrefix)) {
      throw Errors.storageError('Path traversal detected in generated filename');
    }

    const realDest = await realpath(this.dest);
    const realDestPrefix = realDest.endsWith(sep) ? realDest : `${realDest}${sep}`;

    const parent = dirname(resolved);
    let realParent: string;
    try {
      realParent = await realpath(parent);
    } catch {
      throw Errors.storageError('Target directory does not exist');
    }
    if (realParent !== realDest && !realParent.startsWith(realDestPrefix)) {
      throw Errors.storageError('Symlink escape detected in target directory');
    }

    try {
      const targetStat = await lstat(resolved);
      if (targetStat.isSymbolicLink()) {
        throw Errors.storageError('Symlink target file is not permitted');
      }
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }

    return resolved;
  }

  async [HANDLE_BUFFER](data: Uint8Array, info: FileInfo): Promise<StorageResult> {
    await this.ensureDir();

    const resolved = await this.resolveSafeTargetPath(info);

    let fh: Awaited<ReturnType<typeof open>> | undefined;
    let opened = false;
    try {
      fh = await open(resolved, this.openFlags(), 0o600);
      opened = true;
      await fh.writeFile(data);
    } catch (error: unknown) {
      if (fh !== undefined) {
        await fh.close().catch(() => undefined);
        fh = undefined;
      }
      if (opened) {
        await this.removeFile(resolved);
      }
      const message = error instanceof Error ? error.message : 'Unknown write error';
      throw Errors.storageError(message);
    } finally {
      if (fh !== undefined) {
        await fh.close().catch(() => undefined);
      }
    }

    return { size: data.byteLength, path: resolved };
  }

  async handle(stream: ReadableStream<Uint8Array>, info: FileInfo): Promise<StorageResult> {
    await this.ensureDir();

    const resolved = await this.resolveSafeTargetPath(info);

    let size = 0;
    let fh: Awaited<ReturnType<typeof open>> | undefined;
    let opened = false;

    try {
      fh = await open(resolved, this.openFlags(), 0o600);
      opened = true;
      const nodeStream = Readable.fromWeb(
        stream as import('node:stream/web').ReadableStream<Uint8Array>
      );
      const writeStream = fh.createWriteStream({ autoClose: true });
      fh = undefined;

      nodeStream.on('data', (chunk: Buffer | Uint8Array) => {
        size += chunk.length;
      });

      await pipeline(nodeStream, writeStream);
    } catch (error: unknown) {
      if (fh !== undefined) {
        await fh.close().catch(() => undefined);
      }
      if (opened) {
        await this.removeFile(resolved);
      }
      const message = error instanceof Error ? error.message : 'Unknown write error';
      throw Errors.storageError(message);
    }

    return { size, path: resolved };
  }

  async remove(result: StorageResult): Promise<void> {
    if (result.path) {
      await this.removeFile(result.path);
    }
  }

  private async ensureDir(): Promise<void> {
    if (!this.dirCreated) {
      await mkdir(this.dest, { recursive: true });
      this.dirCreated = true;
    }
  }

  private async removeFile(filepath: string): Promise<void> {
    try {
      await unlink(filepath);
    } catch {
      return;
    }
  }

  private static defaultFilename(info: FileInfo): string {
    return `${globalThis.crypto.randomUUID()}-${info.sanitizedName}`;
  }
}
