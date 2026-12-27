#!/usr/bin/env node
import { probePerfCapabilities } from '../src/exec/perf-capabilities.js';
import { PMU_GROUP_REQUIRED_EVENTS } from '../src/measure/perf-stat.js';

const wantJson = process.argv.includes('--json');
const caps = probePerfCapabilities();
const groupSummary = Object.entries(PMU_GROUP_REQUIRED_EVENTS).map(([group, events]) => ({
  group,
  requiredEventCount: events.length,
  events,
}));

const report = {
  schema: 'nextrush-pmu-audit/v1',
  timestamp: new Date().toISOString(),
  capabilities: caps,
  groups: groupSummary,
};

const statAvailable = Boolean(caps.perfStat?.available);
const recordAvailable = Boolean(caps.perfRecord?.available);
const available = statAvailable && recordAvailable;

if (wantJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`PMU Audit: perf_event_paranoid=${caps.perfEventParanoid ?? 'unknown'}`);
  console.log(`  perfStat: ${statAvailable} (${caps.perfStat?.permissionMechanism ?? 'unknown'}) | perfRecord: ${recordAvailable} (${caps.perfRecord?.permissionMechanism ?? 'unknown'})`);
  for (const g of groupSummary) {
    console.log(`  ${g.group}: ${g.requiredEventCount} required events (${g.events.join(', ')})`);
  }
}

process.exitCode = available ? 0 : 1;
