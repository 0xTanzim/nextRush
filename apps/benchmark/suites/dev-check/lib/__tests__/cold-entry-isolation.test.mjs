import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const ENTRIES = join(import.meta.dirname, '..', '..', 'entries');
const ADAPTER_IMPORT = /from\s+['"](@nextrush\/adapter-[a-z]+)['"]/g;

const adaptersImportedBy = (file) => [...new Set([...readFileSync(join(ENTRIES, file), 'utf8').matchAll(ADAPTER_IMPORT)].map((m) => m[1]))];

test('every cold-start entry imports exactly one adapter, so start-up time is not charged for adapters the runtime never uses', () => {
  const entries = readdirSync(ENTRIES).filter((name) => /^coldstart-nextrush.*\.ts$/.test(name));
  assert.ok(entries.length >= 2, `expected a cold-start entry per runtime family, found ${entries.join(', ')}`);
  for (const entry of entries) {
    const adapters = adaptersImportedBy(entry);
    assert.equal(adapters.length, 1, `${entry} imports ${adapters.length} adapters: ${adapters.join(', ')}`);
  }
});

test('the cold-start entries cover the Deno adapter and the web-handler adapter used on Bun and Node', () => {
  const entries = readdirSync(ENTRIES).filter((name) => /^coldstart-nextrush.*\.ts$/.test(name));
  const adapters = new Set(entries.flatMap(adaptersImportedBy));
  assert.ok(adapters.has('@nextrush/adapter-bun'));
  assert.ok(adapters.has('@nextrush/adapter-deno'));
});

test('the measure stage selects the cold-start entry by runtime instead of one entry for all', () => {
  const stage = readFileSync(join(import.meta.dirname, '..', 'stages', 'measure.mjs'), 'utf8');
  assert.match(stage, /coldstart-nextrush-deno/);
  assert.match(stage, /coldstart-nextrush-bun/);
  assert.doesNotMatch(stage, /ctx\.build\('coldstart-nextrush', /);
});
