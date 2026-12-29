import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';
import * as rootApi from '../index.js';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = path.resolve(PKG_DIR, '../..');

const EXT_SYMBOL_NAMES = [
  'CLASS_CONTAINER_KEY',
  'CLASS_INSPECTION_KEY',
  'CLASS_OBSERVED_KEY',
  'CLASS_PARAM_DECORATOR_FACTORY_KEY',
  'CLASS_REBIND_KEY',
  'OBSERVE_ASYNC_FACTORY_KEY',
  'OBSERVE_ATTACH_CAPABILITIES_KEY',
  'OBSERVE_HANDLE_KEY',
  'OBSERVE_MODULE_HANDLE_KEY',
  'OBSERVE_RUN_SYNC_SPAN_KEY',
  'OBSERVE_SAMPLED_CHECK_KEY',
  'OBSERVE_TRACER_CLASS_KEY',
  'OBSERVE_TRACE_SERVICES_KEY',
] as const;

describe('@nextrush/stage-meta/ext cold symbol split', () => {
  it('exports all cold OBSERVE_* and CLASS_* symbols from ./ext with strict identity to root re-exports', async () => {
    const extApi = (await import('../ext.js')) as Record<string, unknown>;
    expect(Object.keys(extApi).sort()).toEqual([...EXT_SYMBOL_NAMES].sort());

    const rootRecord = rootApi as Record<string, unknown>;
    for (const name of EXT_SYMBOL_NAMES) {
      expect(typeof extApi[name]).toBe('symbol');
      expect(extApi[name]).toBe(rootRecord[name]);
    }
  });

  it('tree-shakes unused OBSERVE_* and CLASS_* symbols when importing hot stage-meta symbols', async () => {
    const result = await esbuild.build({
      stdin: {
        contents: `
          import { DISPATCH_SETTLED_SYNC, StageKind } from './packages/stage-meta/src/index.ts';
          export const pair = [DISPATCH_SETTLED_SYNC, StageKind.HANDLER];
        `,
        resolveDir: REPO_ROOT,
        loader: 'ts',
      },
      bundle: true,
      minify: true,
      treeShaking: true,
      format: 'esm',
      platform: 'neutral',
      conditions: ['nextrush-source', 'import', 'default'],
      write: false,
    });

    const text = result.outputFiles[0]!.text;
    expect(text).not.toContain('nr.observeHandle');
    expect(text).not.toContain('nextrush.class.container');
  });
});
