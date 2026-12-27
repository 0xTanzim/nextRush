import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readExistingReport(dir) {
  const file = join(dir, 'results.json');
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

export function checkRunIdCollision(resultsDir, newDirName, report) {
  if (!existsSync(resultsDir)) return { collision: false };

  for (const entry of readdirSync(resultsDir)) {
    if (entry === newDirName || entry === 'latest' || entry === 'baseline') continue;
    const entryPath = join(resultsDir, entry);
    try {
      if (!statSync(entryPath).isDirectory()) continue;
    } catch {
      continue;
    }

    const existing = readExistingReport(entryPath);
    if (!existing || existing.runId !== report.runId) continue;

    return {
      collision: true,
      identical: JSON.stringify(existing) === JSON.stringify(report),
      existingDir: entry,
    };
  }

  return { collision: false };
}
