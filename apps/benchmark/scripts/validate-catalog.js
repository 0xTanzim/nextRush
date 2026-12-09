import { existsSync } from 'node:fs';

import { BUN_FRAMEWORKS, DEFAULT_FRAMEWORKS, FRAMEWORKS } from '../catalog/frameworks.js';
import { FRAMEWORK_DEVIATIONS } from '../catalog/deviations.js';
import { PROFILES } from '../catalog/profiles.js';
import { SCENARIOS } from '../catalog/scenarios.js';
import { IDIOMATIC_SCENARIOS, WORK_MANIFEST } from '../catalog/work-manifest.js';
import { EXIT } from '../src/core/exit-codes.js';
import { SERVERS_DIR } from '../src/core/paths.js';
import { runtimeIds, runtimeOf } from '../src/exec/runtimes.js';
import { validateCatalog } from '../src/measure/catalog-check.js';

const json = process.argv.includes('--json');

const violations = validateCatalog({
  frameworks: FRAMEWORKS,
  scenarios: SCENARIOS,
  deviations: FRAMEWORK_DEVIATIONS,
  profiles: PROFILES,
  workManifest: WORK_MANIFEST,
  idiomaticScenarioIds: IDIOMATIC_SCENARIOS,
  defaultSets: { DEFAULT_FRAMEWORKS, BUN_FRAMEWORKS },
  runtimeOf,
  runtimeIds: runtimeIds(),
  serversDir: SERVERS_DIR,
  fileExists: existsSync,
});

if (json) {
  process.stdout.write(`${JSON.stringify({ ok: violations.length === 0, violations })}\n`);
} else if (violations.length === 0) {
  process.stdout.write(`Catalog OK: ${Object.keys(FRAMEWORKS).length} frameworks, ${SCENARIOS.length} scenarios, ${Object.keys(PROFILES).length} profiles.\n`);
} else {
  for (const v of violations) process.stderr.write(`✗ ${v.code} [${v.subject}] ${v.message}\n    fix: ${v.fix}\n`);
}

process.exit(violations.length === 0 ? EXIT.PASS : EXIT.USAGE);
