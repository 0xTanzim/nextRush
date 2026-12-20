import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const RESOLUTIONS = ['', '.ts', '.js', '.mjs', '/index.js', '/index.ts'];
const SOURCE = /\.(js|mjs|cjs|ts)$/;
const SPECIFIER = /\b(?:from\s*|import\s*\(\s*|import\s+)(['"])(\.{1,2}\/[^'"]*)\1/g;

function listSources(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) listSources(path, files);
    else if (SOURCE.test(entry)) files.push(path);
  }
  return files;
}

export function findBrokenRelativeImports(roots) {
  const broken = [];
  for (const file of roots.flatMap((root) => listSources(root))) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(SPECIFIER)) {
      const target = resolve(dirname(file), match[2]);
      if (!RESOLUTIONS.some((suffix) => existsSync(target + suffix))) broken.push({ file, specifier: match[2] });
    }
  }
  return broken;
}

findBrokenRelativeImports.scanned = (roots) => roots.flatMap((root) => listSources(root)).length;

export const LAYERS = Object.freeze({
  core: Object.freeze([]),
  report: Object.freeze(['core', 'catalog']),
  exec: Object.freeze(['core', 'report', 'catalog']),
  drivers: Object.freeze(['core', 'exec']),
  measure: Object.freeze(['core', 'exec', 'drivers', 'catalog']),
  gates: Object.freeze(['core', 'report', 'exec', 'drivers', 'measure', 'catalog']),
  cli: Object.freeze(['core', 'exec', 'drivers', 'measure', 'gates', 'catalog']),
  doctor: Object.freeze(['core', 'cli', 'exec', 'drivers', 'gates', 'catalog']),
  cloud: Object.freeze(['core', 'cli', 'exec']),
  ledger: Object.freeze(['core', 'gates']),
});

const TESTS_DIR = '__tests__';
const ENTRY_LAYERS = Object.freeze(['catalog', 'scripts', 'suites']);

function isSource(entry) {
  return /\.(js|mjs)$/.test(entry);
}

export function findMisplacedSources(srcDir, layers = LAYERS) {
  const misplaced = [];
  const rootName = srcDir.split(sep).pop();
  const report = (...segments) => [rootName, ...segments].join('/');
  for (const entry of readdirSync(srcDir)) {
    const path = join(srcDir, entry);
    if (!statSync(path).isDirectory()) {
      if (isSource(entry)) misplaced.push(report(entry));
    } else if (entry !== TESTS_DIR && !Object.hasOwn(layers, entry)) {
      misplaced.push(report(entry));
    }
  }
  const testsDir = join(srcDir, TESTS_DIR);
  if (existsSync(testsDir)) {
    for (const entry of readdirSync(testsDir)) {
      const isDir = statSync(join(testsDir, entry)).isDirectory();
      if (isDir ? !Object.hasOwn(layers, entry) : isSource(entry)) misplaced.push(report(TESTS_DIR, entry));
    }
  }
  return misplaced;
}

function domainSources(srcDir, layers) {
  return Object.keys(layers)
    .map((domain) => join(srcDir, domain))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => listSources(dir));
}

function sourcesToScan(rootDir, layers) {
  const srcDir = join(rootDir, 'src');
  const catalogDir = join(rootDir, 'catalog');
  const catalog = existsSync(catalogDir) ? listSources(catalogDir) : [];
  return [...domainSources(srcDir, layers), ...catalog];
}

function domainOf(rootDir, file) {
  const [top, second] = relative(rootDir, file).split(sep);
  return top === 'src' ? second : top;
}

export function findLayerViolations(rootDir, layers = LAYERS) {
  const violations = [];
  for (const file of sourcesToScan(rootDir, layers)) {
    const from = domainOf(rootDir, file);
    const allowed = from === 'catalog' ? [] : layers[from];
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(SPECIFIER)) {
      const [target, ...rest] = relative(rootDir, resolve(dirname(file), match[2])).split(sep);
      const to = target === 'src' ? rest[0] : ENTRY_LAYERS.includes(target) ? target : null;
      if (to === null || to === from) continue;
      if (!allowed.includes(to)) {
        violations.push({ file: relative(rootDir, file).split(sep).join('/'), from, to, specifier: match[2] });
      }
    }
  }
  return violations;
}

findLayerViolations.scanned = (rootDir, layers = LAYERS) => sourcesToScan(rootDir, layers).length;
