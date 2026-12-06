const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const problem = (field, message, fix) => ({ field, message, fix });

export function validateStoredReport(report) {
  if (!isObject(report)) {
    return [problem('report', 'results.json is not a JSON object', 'Regenerate it by re-running the benchmark; do not edit results.json by hand.')];
  }

  const problems = [];
  if (typeof report.runId !== 'string' || report.runId === '') {
    problems.push(problem('runId', 'missing runId', 'Use a results.json written by scripts/run.js.'));
  }
  if (!isObject(report.configuration)) {
    problems.push(problem('configuration', 'missing configuration', 'Use a results.json written by scripts/run.js.'));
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
