/* eslint-disable nextrush/no-runtime-identity-capability -- dev CLI runtime-specific file write; platform optimization */
import { detectRuntime } from '../../runtime/detect.js';
import { getDenoGlobal } from '../../runtime/runtime-globals.js';
import { getNodeFsPromises } from '../../runtime/node-modules.js';

const runtime = detectRuntime();

function generateTempSuffix(): string {
  return `${String(Date.now())}.${Math.random().toString(36).slice(2, 10)}`;
}

export async function writeFileAtomic(path: string, content: string): Promise<void> {
  if (runtime === 'deno') {
    const Deno = getDenoGlobal();
    const tempPath = `${path}.${generateTempSuffix()}.tmp`;
    try {
      await Deno.writeTextFile(tempPath, content);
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

  const suffix = generateTempSuffix();
  const tempPath = `${path}.${suffix}.tmp`;

  try {
    await fs.writeFile(tempPath, content, 'utf-8');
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
