/**
 * Bun-based build with native TypeScript support + AST `static readonly inject` synthesis.
 */

import { getCwd, resolvePath } from '../../runtime/index.js';
import { getBunGlobal } from '../../runtime/runtime-globals.js';
import { getNodeFsPromises } from '../../runtime/node-modules.js';
import { error, log, success } from '../../utils/logger.js';
import { synthesizeStaticInject } from '../../loaders/di-static-inject.mjs';
import { findTypeScriptFiles } from './file-scanner.js';
import type { BuildOptions } from './types.js';

export async function buildWithBun(entry: string, outDir: string, options: BuildOptions): Promise<void> {
  log('Building with Bun...');

  try {
    const Bun = getBunGlobal();

    const cwd = getCwd();
    const sourcemap = options.sourcemap ?? true;
    const minify = options.minify ?? false;
    const swc = await import('@swc/core').catch(() => undefined);

    if (swc) {
      const fs = await getNodeFsPromises();
      const files = await findTypeScriptFiles(cwd, entry);
      const allDiagnostics: string[] = [];
      for (const file of files) {
        const source = await fs.readFile(file.path, 'utf-8');
        const res = synthesizeStaticInject(source, file.path, swc);
        for (const diag of res.diagnostics) {
          allDiagnostics.push(diag.message);
        }
      }
      if (allDiagnostics.length > 0) {
        throw new Error(allDiagnostics.join('\n'));
      }
    }

    const plugins = swc
      ? [
          {
            name: 'nextrush-di-static-inject',
            setup(build: {
              onLoad: (
                opts: { filter: RegExp },
                cb: (args: { path: string }) => Promise<{ contents: string; loader: 'ts' | 'tsx' } | undefined>,
              ) => void;
            }) {
              build.onLoad({ filter: /\.(?:ts|tsx|mts|cts)$/ }, async (args) => {
                if (/[/\\]node_modules[/\\]/.test(args.path)) return undefined;
                const fs = await getNodeFsPromises();
                const source = await fs.readFile(args.path, 'utf-8');
                const res = synthesizeStaticInject(source, args.path, swc);
                return {
                  contents: res.code,
                  loader: args.path.toLowerCase().endsWith('.tsx') ? 'tsx' : 'ts',
                };
              });
            },
          },
        ]
      : undefined;

    const result = await (Bun.build as (opts: unknown) => Promise<{
      success: boolean;
      logs: { message: string }[];
    }>)({
      entrypoints: [resolvePath(cwd, entry)],
      outdir: resolvePath(cwd, outDir),
      target: 'bun',
      sourcemap: sourcemap ? 'external' : 'none',
      minify,
      ...(plugins ? { plugins } : {}),
    });

    if (!result.success) {
      for (const buildLog of result.logs) {
        error(buildLog.message);
      }
      throw new Error('Build failed');
    }

    success(`Built to ${outDir}/`);
  } catch (err) {
    error(`Build failed: ${(err as Error).message}`);
    throw err;
  }
}
