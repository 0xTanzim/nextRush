/* eslint-disable nextrush/no-runtime-identity-capability -- dev CLI runtime-specific file write; platform optimization */
import { randomUUID } from 'node:crypto';
import { detectRuntime } from '../../runtime/detect.js';
import { getDenoGlobal } from '../../runtime/runtime-globals.js';
import { getNodeFsPromises } from '../../runtime/node-modules.js';

const runtime = detectRuntime();

export async function writeFileAtomic(path: string, content: string): Promise<void> {
  if (runtime === 'deno') {
    const Deno = getDenoGlobal();
    const tempPath = `${path}.${randomUUID()}.tmp`;
    try {
      await Deno.writeTextFile(tempPath, content, { createNew: true, mode: 0o600 });
      await Deno.rename(tempPath, path);
    } catch (err) {
      try {
        await Deno.remove(tempPath);
      } catch {
        void 0;
      }
      throw err;
    }
    return;
  }

  const fs = await getNodeFsPromises();

  const tempPath = `${path}.${randomUUID()}.tmp`;

  try {
    await fs.writeFile(tempPath, content, { encoding: 'utf-8', flag: 'wx', mode: 0o600 });
    await fs.rename(tempPath, path);
  } catch (err) {
    try {
      await fs.unlink(tempPath);
    } catch {
      void 0;
    }
    throw err;
  }
}
