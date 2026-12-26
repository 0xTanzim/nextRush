import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { LAYERS, findBrokenRelativeImports, findLayerViolations, findMisplacedSources } from '../../core/layout-check.js';
import { CODE_DIRS, ROOT_DIR } from '../../core/paths.js';

const scratch = mkdtempSync(join(tmpdir(), 'nextrush-layout-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

test('the layout directories exist and the pre-move directories are gone', () => {
  for (const dir of CODE_DIRS) assert.ok(existsSync(join(ROOT_DIR, dir)), `${dir}/ is missing`);
  for (const old of ['config', 'servers', 'scripts/lib', 'scripts/dev-check', 'scripts/alloc', 'scripts/integration', 'src/tools']) {
    assert.ok(!existsSync(join(ROOT_DIR, old)), `${old}/ still exists; it moved in the layout change`);
  }
});

test('every relative import and export in the package resolves to a real file', () => {
  const broken = findBrokenRelativeImports(CODE_DIRS.map((dir) => join(ROOT_DIR, dir)));
  assert.deepEqual(broken, []);
});

test('the scanner reports a planted import that points at a file that does not exist', () => {
  mkdirSync(join(scratch, 'a'), { recursive: true });
  writeFileSync(join(scratch, 'a', 'real.js'), 'export const x = 1;\n');
  writeFileSync(
    join(scratch, 'a', 'user.js'),
    [
      "import { x } fr" + "om './real.js';",
      "import { y } fr" + "om './gone.js';",
      "export { z } fr" + "om '../missing/z.js';",
      "export const w = imp" + "ort('./real.js');",
      '',
    ].join('\n')
  );

  const broken = findBrokenRelativeImports([scratch]);

  assert.deepEqual(
    broken.map((b) => b.specifier),
    ['./gone.js', '../missing/z.js']
  );
  assert.ok(broken.every((b) => b.file.endsWith('user.js')));
});

test('the scanner inspects at least one file, so an empty scan cannot pass', () => {
  assert.ok(findBrokenRelativeImports.scanned(CODE_DIRS.map((dir) => join(ROOT_DIR, dir))) > 100);
});

const SRC_DIR = join(ROOT_DIR, 'src');

const importFrom = (name, spec) => `${'imp'}${'ort'} { ${name} } ${'fr'}${'om'} '${spec}';\n`;
const reExport = (name, spec) => `${'exp'}${'ort'} { ${name} } ${'fr'}${'om'} '${spec}';\n`;
const lazyImport = (spec) => `export const lazy = () => ${'imp'}${'ort'}('${spec}');\n`;

function plant(root, files) {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), body);
  }
}

function freshRoot(name) {
  const root = join(scratch, name);
  mkdirSync(root, { recursive: true });
  return root;
}

test('src holds only the ten domain folders and the tests folder, with no loose source files', () => {
  assert.deepEqual(findMisplacedSources(SRC_DIR), []);
  assert.deepEqual(Object.keys(LAYERS).sort(), ['cli', 'cloud', 'core', 'doctor', 'drivers', 'exec', 'gates', 'ledger', 'measure', 'report']);
});

test('the placement scanner reports a loose source file, an unknown folder, and a loose test file', () => {
  const root = freshRoot('placement');
  plant(root, {
    'src/stray.js': 'export const a = 1;\n',
    'src/core/ok.js': 'export const b = 1;\n',
    'src/misc/x.js': 'export const c = 1;\n',
    'src/__tests__/loose.test.js': 'export const d = 1;\n',
    'src/__tests__/core/ok.test.js': 'export const e = 1;\n',
    'src/__tests__/nowhere/x.test.js': 'export const f = 1;\n',
  });

  assert.deepEqual(findMisplacedSources(join(root, 'src')).sort(), [
    'src/__tests__/loose.test.js',
    'src/__tests__/nowhere',
    'src/misc',
    'src/stray.js',
  ]);
});

test('every import between src domains follows the declared layer direction', () => {
  assert.deepEqual(findLayerViolations(ROOT_DIR), []);
});

test('the layer table is acyclic', () => {
  const state = new Map();
  const visit = (domain, trail) => {
    if (state.get(domain) === 'done') return;
    assert.ok(state.get(domain) !== 'open', `layer cycle: ${[...trail, domain].join(' -> ')}`);
    state.set(domain, 'open');
    for (const next of LAYERS[domain].filter((d) => d !== 'catalog')) visit(next, [...trail, domain]);
    state.set(domain, 'done');
  };
  for (const domain of Object.keys(LAYERS)) visit(domain, []);
});

test('the layer scanner reports core importing gates and an import of the catalog from a layer that may not', () => {
  const root = freshRoot('layers');
  plant(root, {
    'src/core/a.js': importFrom('b', '../gates/b.js') + 'export const a = b;\n',
    'src/core/c.js': importFrom('k', '../../catalog/k.js') + 'export const c = k;\n',
    'src/gates/b.js': importFrom('s', '../core/s.js') + 'export const b = s;\n',
    'src/core/s.js': 'export const s = 1;\n',
    'src/report/r.js': importFrom('s', '../core/s.js') + importFrom('k', '../../catalog/k.js') + 'export const r = s + k;\n',
    'catalog/k.js': 'export const k = 1;\n',
  });

  const violations = findLayerViolations(root);

  assert.deepEqual(
    violations.map((v) => `${v.file} ${v.from}->${v.to}`).sort(),
    ['src/core/a.js core->gates', 'src/core/c.js core->catalog']
  );
});

test('no domain may import from scripts or suites, which sit above src', () => {
  const root = freshRoot('layers-entry');
  plant(root, {
    'src/measure/m.js': importFrom('run', '../../scripts/bench-exec.js') + 'export const m = run;\n',
    'src/exec/e.js': importFrom('check', '../../suites/dev-check/check.mjs') + 'export const e = check;\n',
    'scripts/bench-exec.js': 'export const run = 1;\n',
    'suites/dev-check/check.mjs': 'export const check = 1;\n',
  });

  assert.deepEqual(
    findLayerViolations(root).map((v) => `${v.file} ${v.from}->${v.to}`).sort(),
    ['src/exec/e.js exec->suites', 'src/measure/m.js measure->scripts']
  );
});

test('catalog is data: it may not import anything from src, scripts or suites', () => {
  const root = freshRoot('layers-catalog');
  plant(root, {
    'catalog/config.js': importFrom('t', '../src/core/time.js') + 'export const c = t;\n',
    'catalog/ok.js': importFrom('k', './constants.js') + 'export const o = k;\n',
    'catalog/constants.js': 'export const k = 1;\n',
    'catalog/servers/node/s.js': importFrom('p', '../../../scripts/run.js') + 'export const s = p;\n',
    'src/core/time.js': 'export const t = 1;\n',
    'scripts/run.js': 'export const p = 1;\n',
  });

  assert.deepEqual(
    findLayerViolations(root).map((v) => `${v.file} ${v.from}->${v.to}`).sort(),
    ['catalog/config.js catalog->core', 'catalog/servers/node/s.js catalog->scripts']
  );
});

test('the layer scanner follows dynamic imports and re-exports, and skips the tests folder', () => {
  const root = freshRoot('layers-dynamic');
  plant(root, {
    'src/core/a.js': lazyImport('../cli/x.js'),
    'src/core/b.js': reExport('x', '../cli/x.js'),
    'src/cli/x.js': 'export const x = 1;\n',
    'src/__tests__/core/t.test.js': importFrom('x', '../../cli/x.js') + 'export const t = x;\n',
  });

  assert.deepEqual(
    findLayerViolations(root).map((v) => v.file).sort(),
    ['src/core/a.js', 'src/core/b.js']
  );
});

test('the layer scanner inspects real source files, so an empty scan cannot pass', () => {
  assert.ok(findLayerViolations.scanned(ROOT_DIR) > 60);
});

const BANNED_LEGACY_SYMBOLS = [
  'parseLenient',
  'eluP99Ms',
  'errors.timeouts',
  'clientCpuAvgPct',
  'ENABLE_ELU_SAMPLE',
  'DEFAULT_PERF_EVENTS',
  'EXTENDED_PERF_EVENTS',
  'CACHE_PERF_EVENTS',
  'FRONTEND_PERF_EVENTS',
  'TMA_L1_PERF_EVENTS',
  'getRequestedTool',
  'cpuReservation',
  'environmentStart.governor',
];

function collectCodeFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'results' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectCodeFiles(full));
    else if (/\.(m?js|ts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('zero-legacy guardrail: banned legacy symbols do not reappear in src, scripts, catalog, or suites', () => {
  const files = ['src', 'scripts', 'catalog', 'suites'].flatMap((d) => collectCodeFiles(join(ROOT_DIR, d)));
  assert.ok(files.length > 50, 'guardrail must scan real source files');
  const violations = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const sym of BANNED_LEGACY_SYMBOLS) {
      if (text.includes(sym)) violations.push(`${file.slice(ROOT_DIR.length + 1)}: ${sym}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('strict-cli guardrail: no parseArgs calls without an explicit second spec argument', () => {
  const files = ['src', 'scripts', 'suites'].flatMap((d) => collectCodeFiles(join(ROOT_DIR, d)));
  const bareCalls = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const re = /(?<!function\s)\bparseArgs\(/g;
    let match;
    while ((match = re.exec(text)) !== null) {
      let depth = 1;
      let i = match.index + match[0].length;
      let hasTopLevelComma = false;
      while (i < text.length && depth > 0) {
        const ch = text[i++];
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        else if (ch === ',' && depth === 1) hasTopLevelComma = true;
      }
      if (!hasTopLevelComma) {
        bareCalls.push(file.slice(ROOT_DIR.length + 1));
        break;
      }
    }
  }
  assert.deepEqual(bareCalls, []);
});
