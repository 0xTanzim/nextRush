#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = new URL('../../../../', import.meta.url).pathname;
const PACKAGES_DIR = join(REPO_ROOT, 'packages');

function findPackageJsonFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '__tests__') continue;
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...findPackageJsonFiles(fullPath));
    } else if (entry === 'package.json') {
      results.push(fullPath);
    }
  }
  return results;
}

const packageJsonPaths = findPackageJsonFiles(PACKAGES_DIR);

/** @type {Map<string, {version: string, deps: string[], externalDeps: string[], filePath: string}>} */
const registry = new Map();

for (const filePath of packageJsonPaths) {
  const pkg = JSON.parse(readFileSync(filePath, 'utf8'));
  if (!pkg.name) continue;
  const allDeps = { ...(pkg.dependencies ?? {}) };
  const internalDeps = Object.keys(allDeps).filter((d) => d.startsWith('@nextrush/'));
  const externalDeps = Object.keys(allDeps).filter((d) => !d.startsWith('@nextrush/'));
  registry.set(pkg.name, {
    version: pkg.version,
    deps: internalDeps,
    externalDeps,
    filePath: filePath.replace(REPO_ROOT, ''),
  });
}

console.log('# Real @nextrush/* dependency edges (from package.json "dependencies")\n');
console.log(`Scanned ${registry.size} package.json files under packages/.\n`);

const sortedNames = [...registry.keys()].sort();
for (const name of sortedNames) {
  const info = registry.get(name);
  const depStr = info.deps.length > 0 ? info.deps.join(', ') : '(none)';
  const extStr = info.externalDeps.length > 0 ? ` [external: ${info.externalDeps.join(', ')}]` : '';
  console.log(`- **${name}** \`${info.version}\` → ${depStr}${extStr}`);
}

console.log('\n## Mermaid (generated)\n');
console.log('```mermaid');
console.log('graph LR');

const RESERVED_NODE_IDS = new Set(['class', 'end', 'click', 'style', 'linkstyle', 'classdef', 'subgraph', 'direction', 'graph', 'flowchart']);

function nodeId(pkgName) {
  const base = pkgName.replace('@nextrush/', '').replace(/[/-]/g, '_');
  return RESERVED_NODE_IDS.has(base) ? `${base}_pkg` : base;
}

for (const name of sortedNames) {
  const id = nodeId(name);
  const label = name.replace('@nextrush/', '');
  console.log(`    ${id}["${label}"]`);
}
console.log('');
for (const name of sortedNames) {
  const info = registry.get(name);
  const fromId = nodeId(name);
  for (const dep of info.deps) {
    if (!registry.has(dep)) continue;
    console.log(`    ${fromId} --> ${nodeId(dep)}`);
  }
}
console.log('```');

let edgeCount = 0;
for (const info of registry.values()) edgeCount += info.deps.filter((d) => registry.has(d)).length;
console.log(`\n<!-- ${registry.size} nodes, ${edgeCount} internal @nextrush/* edges -->`);
