import {
  LEGACY_REPORT_SCHEMA_V1,
  STORED_REPORT_SCHEMA_V2,
} from '../core/environment-fingerprint.js';

export const STORED_REPORT_SCHEMA = STORED_REPORT_SCHEMA_V2;
export { LEGACY_REPORT_SCHEMA_V1 };
export const SUPPORTED_STORED_REPORT_SCHEMAS = Object.freeze([STORED_REPORT_SCHEMA]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const problem = (field, message, fix) => ({ field, message, fix });

export function validateStoredReport(report) {
  if (!isObject(report)) {
    return [problem('report', 'results.json is not a JSON object', 'Regenerate it by re-running the benchmark; do not edit results.json by hand.')];
  }

  const problems = [];
  if (report.schemaVersion === LEGACY_REPORT_SCHEMA_V1) {
    problems.push(
      problem(
        'schemaVersion',
        `legacy results schema ${JSON.stringify(report.schemaVersion)} (E_INCOMPARABLE_SCHEMA_V1) is incomparable with ${STORED_REPORT_SCHEMA}`,
        `Re-run the benchmark on this build to generate ${STORED_REPORT_SCHEMA}; legacy v1 reports lack canonical environment, placement, and attribution evidence.`
      )
    );
  } else if (!SUPPORTED_STORED_REPORT_SCHEMAS.includes(report.schemaVersion)) {
    problems.push(
      problem(
        'schemaVersion',
        `unsupported results schema ${JSON.stringify(report.schemaVersion)}`,
        `This build reads: ${SUPPORTED_STORED_REPORT_SCHEMAS.join(', ')}. Update the harness, or regenerate the report with the build that wrote it.`
      )
    );
  }
  if (typeof report.runId !== 'string' || report.runId === '') {
    problems.push(problem('runId', 'missing runId', 'Use a results.json written by scripts/run.js.'));
  }
  if (!isObject(report.configuration)) {
    problems.push(problem('configuration', 'missing configuration', 'Use a results.json written by scripts/run.js.'));
  }
  if (report.environmentFingerprint !== undefined && !isObject(report.environmentFingerprint)) {
    problems.push(
      problem(
        'environmentFingerprint',
        'environmentFingerprint must be a plain object when present',
        'Re-run the benchmark to generate a valid environmentFingerprint object.'
      )
    );
  }
  if (!isObject(report.results)) {
    problems.push(problem('results', 'missing results', 'Use a results.json written by scripts/run.js.'));
    return problems;
  }

  for (const [id, entry] of Object.entries(report.results)) {
    if (!isObject(entry)) {
      problems.push(problem(`results.${id}`, 'framework entry is not an object', 'Re-run the benchmark.'));
    } else if (!entry.error && !isObject(entry.scenarios)) {
      problems.push(problem(`results.${id}.scenarios`, 'framework entry has neither scenarios nor an error', 'Re-run the benchmark.'));
    }
  }
  return problems;
}
