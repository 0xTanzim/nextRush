import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
async function loadRolldown(): Promise<{
  rolldown: (opts: { input: string }) => Promise<{
    write: (outOpts: { file: string; format: string; minify: boolean }) => Promise<unknown>;
    close: () => Promise<void>;
  }>;
}> {
  const tsdownEntry = require.resolve('tsdown', { paths: [PKG_DIR] });
  const rolldownEntry = require.resolve('rolldown', { paths: [tsdownEntry] });
  return (await import(pathToFileURL(rolldownEntry).href)) as {
    rolldown: (opts: { input: string }) => Promise<{
      write: (outOpts: { file: string; format: string; minify: boolean }) => Promise<unknown>;
      close: () => Promise<void>;
    }>;
  };
}

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST_INDEX = path.join(PKG_DIR, 'dist/index.js');

const SKIP_EXPORTS = new Set([
  'ERROR_CODES',
  'GENERIC_ERROR_CODE',
  'HTTP_STATUS_MESSAGES',
  'VALIDATION_ERROR_CODE',
  'CAUGHT_ERROR_KEY',
  'NEXTRUSH_ERROR_BRAND',
  'UNTRACEABLE_TRACE_ID',
]);

async function loadExportedClassNames(): Promise<string[]> {
  const mod = (await import(DIST_INDEX)) as Record<string, unknown>;
  return Object.entries(mod)
    .filter(([key, val]) => !SKIP_EXPORTS.has(key) && typeof val === 'function' && /^[A-Z]/.test(key))
    .map(([key]) => key)
    .sort();
}

function makeProbeSource(names: readonly string[]): string {
  const imports = [...names, 'createError', 'toErrorEnvelope'].join(', ');
  const list = names.map((n) => `[${JSON.stringify(n)}, ${n}]`).join(', ');
  return `
    import { ${imports} } from ${JSON.stringify(DIST_INDEX)};
    export function verifyAll() {
      const entries = [${list}];
      const failures = [];
      for (const [expected, Ctor] of entries) {
        if (Ctor.name !== expected) failures.push(expected + ':ctor=' + Ctor.name);
        let inst;
        if (expected === 'MethodNotAllowedError') inst = new Ctor(['GET'], 'm');
        else if (expected === 'CapabilityNotInitializedError') inst = new Ctor('cap', 'm');
        else if (expected === 'StructuredError') inst = new Ctor('CODE', 'm');
        else if (expected === 'RequiredFieldError') inst = new Ctor('f');
        else if (expected === 'TypeMismatchError') inst = new Ctor('f', 'string', 123);
        else if (expected === 'RangeValidationError') inst = new Ctor('f', 1, 5);
        else if (expected === 'LengthError') inst = new Ctor('f', 1, 5);
        else if (expected === 'PatternError') inst = new Ctor('f', 'abc');
        else if (expected === 'InvalidEmailError') inst = new Ctor('f');
        else if (expected === 'InvalidUrlError') inst = new Ctor('f');
        else if (expected === 'HttpError') inst = new Ctor(500, 'm');
        else inst = new Ctor('m');
        if (inst.name !== expected) failures.push(expected + ':name=' + inst.name);
        const json = inst.toJSON();
        if (expected !== 'StructuredError' && json.error !== expected) {
          failures.push(expected + ':json=' + String(json.error));
        }
        const env = toErrorEnvelope(inst, { isProduction: false });
        if (expected !== 'StructuredError' && env.error !== expected) {
          failures.push(expected + ':env=' + String(env.error));
        }
        if (typeof inst.stack === 'string' && !inst.stack.startsWith(expected + ':')) {
          failures.push(expected + ':stack=' + inst.stack.split('\\n')[0]);
        }
      }
      const nf = createError(404, 'missing');
      if (nf.name !== 'NotFoundError') failures.push('createError(404):name=' + nf.name);
      if (toErrorEnvelope(nf, { isProduction: false }).error !== 'NotFoundError') {
        failures.push('createError(404):env=' + String(toErrorEnvelope(nf, { isProduction: false }).error));
      }
      return { count: entries.length, failures };
    }
  `;
}

describe('@nextrush/errors minified class-name preservation and tree-shaking', () => {
  it.skipIf(!existsSync(DIST_INDEX))(
    'preserves all 52 exported error class names under esbuild --bundle --minify --keep-names=false',
    async () => {
      const names = await loadExportedClassNames();
      expect(names.length).toBe(52);

      const res = await esbuild.build({
        stdin: {
          contents: makeProbeSource(names),
          resolveDir: PKG_DIR,
          loader: 'js',
        },
        bundle: true,
        minify: true,
        keepNames: false,
        format: 'esm',
        platform: 'neutral',
        write: false,
      });

      const code = res.outputFiles[0]!.text;
      const mod = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as {
        verifyAll: () => { count: number; failures: string[] };
      };
      const result = mod.verifyAll();
      expect(result.count).toBe(52);
      expect(result.failures).toEqual([]);
    },
  );

  it.skipIf(!existsSync(DIST_INDEX))(
    'preserves all 52 exported error class names under bun build --minify',
    async () => {
      const names = await loadExportedClassNames();
      const dir = mkdtempSync(path.join(tmpdir(), 'nr-err-bun-min-'));
      try {
        const entry = path.join(dir, 'entry.js');
        const out = path.join(dir, 'out.js');
        writeFileSync(entry, makeProbeSource(names), 'utf8');
        const build = spawnSync('bun', ['build', entry, '--minify', '--target=bun', `--outfile=${out}`], {
          encoding: 'utf8',
        });
        expect(build.status, build.stderr).toBe(0);
        const code = readFileSync(out, 'utf8');
        const mod = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as {
          verifyAll: () => { count: number; failures: string[] };
        };
        const result = mod.verifyAll();
        expect(result.count).toBe(52);
        expect(result.failures).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!existsSync(DIST_INDEX))(
    'preserves all 52 exported error class names under rolldown minify: true',
    async () => {
      const names = await loadExportedClassNames();
      const dir = mkdtempSync(path.join(tmpdir(), 'nr-err-rolldown-min-'));
      try {
        const entry = path.join(dir, 'entry.js');
        const out = path.join(dir, 'out.js');
        writeFileSync(entry, makeProbeSource(names), 'utf8');
        const { rolldown } = await loadRolldown();
        const bundle = await rolldown({ input: entry });
        await bundle.write({ file: out, format: 'esm', minify: true });
        await bundle.close();
        const code = readFileSync(out, 'utf8');
        const mod = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as {
          verifyAll: () => { count: number; failures: string[] };
        };
        const result = mod.verifyAll();
        expect(result.count).toBe(52);
        expect(result.failures).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!existsSync(DIST_INDEX))(
    'drops unused HttpError when importing only NextRushError in esbuild and rolldown',
    async () => {
      const esRes = await esbuild.build({
        stdin: {
          contents: `import { NextRushError } from ${JSON.stringify(DIST_INDEX)}; export const err = new NextRushError('only');`,
          resolveDir: PKG_DIR,
          loader: 'js',
        },
        bundle: true,
        minify: true,
        treeShaking: true,
        keepNames: false,
        format: 'esm',
        platform: 'neutral',
        write: false,
      });
      const esText = esRes.outputFiles[0]!.text;
      expect(esText.includes('HttpError')).toBe(false);

      const dir = mkdtempSync(path.join(tmpdir(), 'nr-err-rolldown-shake-'));
      try {
        const entry = path.join(dir, 'entry.js');
        const out = path.join(dir, 'out.js');
        writeFileSync(
          entry,
          `import { NextRushError } from ${JSON.stringify(DIST_INDEX)}; export const err = new NextRushError('only');`,
          'utf8',
        );
        const { rolldown } = await loadRolldown();
        const bundle = await rolldown({ input: entry });
        await bundle.write({ file: out, format: 'esm', minify: true });
        await bundle.close();
        const rdText = readFileSync(out, 'utf8');
        expect(rdText.includes('HttpError')).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
