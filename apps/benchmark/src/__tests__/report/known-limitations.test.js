import assert from 'node:assert/strict';
import { test } from 'node:test';

import { KNOWN_LIMITATIONS } from '../../../catalog/limitations.js';
import { generateMarkdownReport } from '../../../scripts/report-md.js';
import { composedReport } from './report-fixtures.js';

test('the methodology section prints every known limitation from the catalog', () => {
  const markdown = generateMarkdownReport(composedReport());
  assert.match(markdown, /\*\*Known limitations:\*\*/);
  for (const limitation of KNOWN_LIMITATIONS) {
    assert.ok(markdown.includes(limitation.text), `limitation "${limitation.id}" is missing from the report`);
  }
});

test('limitation ids are unique kebab-case and each text is non-empty', () => {
  const ids = KNOWN_LIMITATIONS.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const { id, text } of KNOWN_LIMITATIONS) {
    assert.match(id, /^[a-z][a-z0-9-]*$/);
    assert.ok(text.length > 40, id);
  }
});
