#!/usr/bin/env node

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const OUT_DIR = join(__dirname, '../../apps/website/out');
const BASE_PATH = process.env.NEXTRUSH_DOCS_BASE_PATH ?? '';

if (!BASE_PATH) {
  process.stdout.write('postbuild: NEXTRUSH_DOCS_BASE_PATH not set — skipping.\n');
  process.exit(0);
}

const prefix = BASE_PATH.startsWith('/') ? BASE_PATH : `/${BASE_PATH}`;

function collect(dir: string, ext: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collect(full, ext, files);
    else if (extname(full) === ext) files.push(full);
  }
  return files;
}

const targets = [...collect(OUT_DIR, '.html'), ...collect(OUT_DIR, '.txt')];
let count = 0;

const ASSET_RE = /(["'])\/(?:_next\/static|favicon)\//g;

for (const file of targets) {
  const original = readFileSync(file, 'utf-8');
  const updated = original.replace(ASSET_RE, `$1${prefix}/`);
  if (updated !== original) {
    writeFileSync(file, updated, 'utf-8');
    count++;
  }
}

process.stdout.write(
  `postbuild: rewrote asset paths in ${count}/${targets.length} files (prefix: ${prefix})\n`
);
