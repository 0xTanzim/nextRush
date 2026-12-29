import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { keepClassNames } from './keep-class-names.mjs';

const require = createRequire(import.meta.url);

async function loadRolldown() {
  const tsdownEntry = require.resolve('tsdown', { paths: [path.resolve(process.cwd(), 'packages/errors')] });
  const rolldownEntry = require.resolve('rolldown', { paths: [tsdownEntry] });
  return import(pathToFileURL(rolldownEntry).href);
}

async function runPluginViaRolldown(source, { applyPlugin = true, minify = false } = {}) {
  const { rolldown } = await loadRolldown();
  const bundle = await rolldown({
    input: 'virtual:entry',
    plugins: [
      {
        name: 'virtual',
        resolveId: (id) => (id === 'virtual:entry' ? id : null),
        load: (id) => (id === 'virtual:entry' ? source : null),
      },
      ...(applyPlugin ? [keepClassNames()] : []),
    ],
  });
  try {
    const out = await bundle.generate({ format: 'esm', minify });
    return out.output[0].code;
  } finally {
    await bundle.close();
  }
}

async function evaluate(code) {
  return import(`data:text/javascript,${encodeURIComponent(code)}`);
}

test('throws when renderChunk is called without a parser context', () => {
  assert.throws(
    () => keepClassNames().renderChunk('var x = class {};\n', { fileName: 'chunk.js' }),
    /this\.parse/,
  );
});

test('leaves chunks without a class expression untouched through rolldown', async () => {
  const { rolldown } = await loadRolldown();
  let returnVal = 'unset';
  const base = keepClassNames();
  const bundle = await rolldown({
    input: 'virtual:entry',
    plugins: [
      {
        name: 'virtual',
        resolveId: (id) => (id === 'virtual:entry' ? id : null),
        load: (id) => (id === 'virtual:entry' ? 'export const x = 1;\n' : null),
      },
      {
        name: 'spy',
        renderChunk(code, chunk) {
          returnVal = base.renderChunk.call(this, code, chunk);
          return returnVal;
        },
      },
    ],
  });
  await bundle.generate({ format: 'esm' });
  await bundle.close();
  assert.equal(returnVal, null);
});

test('leaves non-JS chunks (.d.ts) untouched', () => {
  const res = keepClassNames().renderChunk('export declare const x: number;\n', {
    fileName: 'index.d.ts',
  });
  assert.equal(res, null);
});

test('preserves self-named and anonymous class names under esbuild minify with keepNames disabled', async () => {
  const esbuild = await import('esbuild');
  const src = [
    'export const ValidationError = class ValidationError extends Error {',
    '  constructor(m) { super(m); this.name = this.constructor.name; }',
    '  static make() { return new ValidationError("v"); }',
    '};',
    'export const BadRequestError = class extends Error {',
    '  constructor(m) { super(m); this.name = this.constructor.name; }',
    '};',
  ].join('\n');

  const bundled = await runPluginViaRolldown(src);
  const minified = await esbuild.transform(bundled, {
    loader: 'js',
    target: 'esnext',
    format: 'esm',
    minify: true,
    keepNames: false,
  });

  const mod = await evaluate(minified.code);
  assert.equal(mod.ValidationError.name, 'ValidationError');
  assert.equal(mod.ValidationError.make().name, 'ValidationError');
  assert.equal(mod.BadRequestError.name, 'BadRequestError');
  assert.equal(new mod.BadRequestError('b').name, 'BadRequestError');
});

test('handles multi-declarator, mixin object literal, regex /}/ and /"/, and ignores template literals', async () => {
  const src = [
    'function mixin(opts) { return class { static opts = opts; }; }',
    'const sample = `var Fake = class Fake {}`;',
    'export var AlphaError = class extends Error {',
    '  re1 = /}/;',
    '  re2 = /"/;',
    '  fake = sample;',
    '}, BetaError = class extends mixin({ a: 1 }) {};',
  ].join('\n');

  const bundled = await runPluginViaRolldown(src);
  assert.equal(bundled.includes('__nrKeepName(class Fake'), false);

  const mod = await evaluate(bundled);
  assert.equal(mod.AlphaError.name, 'AlphaError');
  assert.equal(mod.BetaError.name, 'BetaError');
  assert.deepEqual(mod.BetaError.opts, { a: 1 });
  const alpha = new mod.AlphaError('ok');
  assert.equal(alpha.re1.test('}'), true);
  assert.equal(alpha.re2.test('"'), true);
  assert.equal(alpha.fake, 'var Fake = class Fake {}');
});

test('appends hoisted helper at footer so line numbers and "use strict" after leading comments stay intact', async () => {
  const rawChunk = [
    '// leading banner comment',
    '"use strict";',
    'var OnlyClass = class extends Error {',
    '  probe() {',
    '    return 42;',
    '  }',
    '};',
    'function checkStrict() { return this; }',
    'export { OnlyClass, checkStrict };',
  ].join('\n');

  const { rolldown } = await loadRolldown();
  let captured = '';
  const base = keepClassNames();
  const bundle = await rolldown({
    input: 'virtual:entry',
    plugins: [
      {
        name: 'virtual',
        resolveId: (id) => (id === 'virtual:entry' ? id : null),
        load: (id) => (id === 'virtual:entry' ? rawChunk : null),
      },
      {
        name: 'direct-parse',
        renderChunk() {
          const out = base.renderChunk.call(this, rawChunk, { fileName: 'entry.js' });
          captured = out.code;
          return out;
        },
      },
    ],
  });
  await bundle.generate({ format: 'esm' });
  await bundle.close();

  const rawLines = rawChunk.split('\n');
  const outLines = captured.split('\n');
  assert.equal(outLines[0], '// leading banner comment');
  assert.equal(outLines[1], '"use strict";');
  assert.equal(outLines[4], rawLines[4]);
  assert.equal(outLines[7], rawLines[7]);
  assert.match(outLines.at(-2) || outLines.at(-1), /^function __nrKeepName\(/);

  const { OnlyClass, checkStrict } = await evaluate(captured);
  assert.equal(OnlyClass.name, 'OnlyClass');
  assert.equal(checkStrict(), undefined);

  const shebangChunk = `#!/usr/bin/env node\n${rawChunk}`;
  let shebangOut = '';
  const sbBundle = await rolldown({
    input: 'virtual:entry',
    plugins: [
      {
        name: 'virtual',
        resolveId: (id) => (id === 'virtual:entry' ? id : null),
        load: (id) => (id === 'virtual:entry' ? rawChunk : null),
      },
      {
        name: 'direct-parse',
        renderChunk() {
          const out = base.renderChunk.call(this, shebangChunk, { fileName: 'bin.js' });
          shebangOut = out.code;
          return out;
        },
      },
    ],
  });
  await sbBundle.generate({ format: 'esm' });
  await sbBundle.close();
  assert.equal(shebangOut.split('\n')[0], '#!/usr/bin/env node');
  assert.equal(shebangOut.split('\n')[2], '"use strict";');
  assert.match(shebangOut.trimEnd().split('\n').at(-1), /^function __nrKeepName\(/);
});

test('wraps classes with pure annotations so unused classes are tree-shaken by esbuild', async () => {
  const esbuild = await import('esbuild');
  const src = [
    'export var UsedError = class UsedError extends Error {',
    '  constructor(m) { super(m); this.name = this.constructor.name; }',
    '  static make() { return new UsedError("u"); }',
    '};',
    'export var UnusedError = class extends UsedError {',
    '  constructor(m) { super(m || "sentinel-unused-body"); }',
    '};',
  ].join('\n');

  const chunk = await runPluginViaRolldown(src);
  const res = await esbuild.build({
    stdin: {
      contents: `import { UsedError } from 'virtual:chunk'; export const out = UsedError.make();`,
      resolveDir: process.cwd(),
      loader: 'js',
    },
    bundle: true,
    minify: true,
    treeShaking: true,
    keepNames: false,
    format: 'esm',
    platform: 'neutral',
    write: false,
    plugins: [
      {
        name: 'virtual-chunk',
        setup(build) {
          build.onResolve({ filter: /^virtual:chunk$/ }, (args) => ({
            path: args.path,
            namespace: 'virtual',
          }));
          build.onLoad({ filter: /.*/, namespace: 'virtual' }, () => ({
            contents: chunk,
            loader: 'js',
          }));
        },
      },
    ],
  });

  const text = res.outputFiles[0].text;
  assert.equal(text.includes('UnusedError'), false, `expected UnusedError to be dropped:\n${text}`);
  assert.equal(text.includes('sentinel-unused-body'), false);
  const { out } = await evaluate(text);
  assert.equal(out.name, 'UsedError');
  assert.equal(out.constructor.name, 'UsedError');
});
