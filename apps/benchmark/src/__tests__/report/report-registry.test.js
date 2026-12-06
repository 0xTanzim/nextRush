import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { generateArtifacts, generateMarkdownReport } from '../../../scripts/report-md.js';
import {
  REPORT_ARTIFACTS,
  REPORT_SECTIONS,
  registerReportArtifact,
  registerReportSection,
  unregisterReportArtifact,
  unregisterReportSection,
} from '../../report/report-registry.js';
import { composedReport } from './report-fixtures.js';

const report = composedReport;

afterEach(() => {
  unregisterReportSection('custom');
  unregisterReportSection('before-scoreboard');
  unregisterReportArtifact('extra.txt');
});

test('the built-in sections keep the order the report has always been written in', () => {
  assert.deepEqual(
    REPORT_SECTIONS.map((section) => section.id),
    [
      'header',
      'system',
      'load-configuration',
      'frameworks',
      'deviations',
      'work-manifest',
      'scenarios',
      'scoreboard',
      'winners',
      'per-scenario',
      'latency',
      'resources',
      'efficiency',
      'raw-results',
      'methodology',
    ]
  );
});

test('the built-in artifacts are the four files every run writes', () => {
  assert.deepEqual(
    REPORT_ARTIFACTS.map((artifact) => artifact.file),
    ['REPORT.md', 'README-TABLES.md', 'results.csv', 'scoreboard.json']
  );
});

test('a section registered after another appears right after it in the markdown', () => {
  registerReportSection({ id: 'custom', build: () => ['## Custom section', ''] }, { after: 'winners' });
  const ids = REPORT_SECTIONS.map((section) => section.id);
  assert.equal(ids[ids.indexOf('winners') + 1], 'custom');
  assert.match(generateMarkdownReport(report()), /## Custom section/);
});

test('a section registered before another is placed first, and a missing anchor is refused', () => {
  registerReportSection({ id: 'before-scoreboard', build: () => ['## Before scoreboard'] }, { before: 'scoreboard' });
  const ids = REPORT_SECTIONS.map((section) => section.id);
  assert.equal(ids[ids.indexOf('scoreboard') - 1], 'before-scoreboard');
  assert.throws(() => registerReportSection({ id: 'custom', build: () => [] }, { after: 'nowhere' }), /no section "nowhere"/);
});

test('a section can declare when it applies, and is skipped otherwise', () => {
  registerReportSection({ id: 'custom', when: ({ ranked }) => !ranked, build: () => ['## Only single'] });
  assert.doesNotMatch(generateMarkdownReport(report()), /Only single/);
});

test('registering a section with a duplicate id or without build is rejected', () => {
  assert.throws(() => registerReportSection({ id: 'scoreboard', build: () => [] }), /already registered/);
  assert.throws(() => registerReportSection({ id: 'custom' }), /must provide \{ id, build/);
});

test('an artifact registered by a plug-in is written next to the built-in ones', () => {
  registerReportArtifact({ file: 'extra.txt', build: (scoreboard) => `${scoreboard.runId}\n` });
  const artifacts = generateArtifacts(report());
  assert.equal(artifacts['extra.txt'], 'compose-run\n');
  assert.ok(artifacts['REPORT.md'].length > 0);
  assert.throws(() => registerReportArtifact({ file: 'REPORT.md', build: () => '' }), /already registered/);
});
