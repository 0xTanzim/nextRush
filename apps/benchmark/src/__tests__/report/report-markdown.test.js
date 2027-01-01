import assert from 'node:assert/strict';
import { test } from 'node:test';

import { generateArtifacts, generateMarkdownReport } from '../../../scripts/report-md.js';
import { composedReport } from './report-fixtures.js';

test('report ranks every scenario, not only hello-world', () => {
  const md = generateMarkdownReport(composedReport());

  assert.match(md, /## Per-scenario rankings/);
  assert.match(md, /### 1\. Hello World — `hello-world` · like-for-like/);
  assert.match(md, /### 2\. Middleware Stack — `middleware-stack` · ⚠️ idiomatic/);
});

test('report carries a scenario-winners table and an overall ratio ranking', () => {
  const md = generateMarkdownReport(composedReport());

  assert.match(md, /## Scenario winners @ 64 connections/);
  assert.match(md, /### Overall ranking — like-for-like scenarios only/);
  assert.match(md, /### Overall ranking — all 2 scenarios/);
});

test('report exposes the winner at every concurrency level, not just the headline one', () => {
  const md = generateMarkdownReport(composedReport());

  assert.match(md, /### Winners by concurrency level/);
  const matrix = md.slice(md.indexOf('### Winners by concurrency level'));
  const helloRow = matrix.split('\n').find((line) => line.startsWith('| Hello World'));
  assert.match(helloRow, /NextRush v4/);
  assert.match(helloRow, /Raw Node.js/);
});

test('report includes charts, resources and methodology', () => {
  const md = generateMarkdownReport(composedReport());

  assert.ok((md.match(/```mermaid/g) || []).length >= 4, 'expected at least four charts');
  assert.match(md, /## Resource Usage/);
  assert.match(md, /## Latency @ 64 connections/);
  assert.match(md, /## Fairness and methodology/);
  assert.match(md, /## Reproduce this/);
});

test('report ranks at the highest concurrency level by default and honours an override', () => {
  assert.match(generateMarkdownReport(composedReport()), /Ranked at \*\*64 connections\*\*/);
  assert.match(generateMarkdownReport(composedReport(), { rankAt: 1 }), /Ranked at \*\*1 connections\*\*/);
});

test('report warns when the profile is not publishable', () => {
  const report = composedReport();
  report.publishable = false;
  report.configuration.runs = 1;

  const md = generateMarkdownReport(report);
  assert.match(md, /NOT publishable/);
  assert.match(md, /single run — no variance/);
});

test('generateArtifacts emits the report, README tables, CSV and scoreboard', () => {
  const artifacts = generateArtifacts(composedReport());

  assert.deepEqual(Object.keys(artifacts).sort(), [
    'README-TABLES.md',
    'REPORT.md',
    'results.csv',
    'scoreboard.json',
  ]);
  assert.doesNotMatch(artifacts['README-TABLES.md'], /```mermaid/, 'npm renders no Mermaid');
  const json = JSON.parse(artifacts['scoreboard.json']);
  assert.equal(typeof json.overall.likeForLike.cellCount, 'number');
  assert.equal(json.scoring.resamples, 2000);
  assert.equal(json.ratios['hello-world'][64]['nextrush-node'].baselineId, 'raw-node');
});
