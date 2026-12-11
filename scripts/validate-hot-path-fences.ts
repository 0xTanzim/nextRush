import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface FenceEntry {
  readonly id: string;
  readonly file: string;
  readonly symbols: readonly string[];
  readonly invariant: string;
}

interface FenceManifest {
  readonly fences: readonly FenceEntry[];
}

export function findFenceViolations(manifest: FenceManifest, root: string): string[] {
  const violations: string[] = [];
  for (const fence of manifest.fences) {
    let source: string;
    try {
      source = readFileSync(resolve(root, fence.file), 'utf8');
    } catch {
      violations.push(`${fence.id}: fenced file is missing: ${fence.file}`);
      continue;
    }
    for (const symbol of fence.symbols) {
      const declaration = new RegExp(
        `(function\\s+${symbol}\\b|\\b${symbol}\\s*\\([^)]*\\)\\s*(:[^{]*)?\\{|\\b${symbol}\\s*\\(.*\\)\\s*\\{)`
      );
      if (!declaration.test(source)) {
        violations.push(`${fence.id}: symbol "${symbol}" not found in ${fence.file}`);
      }
    }
  }
  return violations;
}

function main(): void {
  const manifestPath = process.argv[2] ?? 'apps/benchmark/suites/dev-check/hot-path-fences.json';
  const manifest = JSON.parse(readFileSync(resolve(manifestPath), 'utf8')) as FenceManifest;
  const violations = findFenceViolations(manifest, process.cwd());
  if (violations.length > 0) {
    console.error('Hot-path fence violations:');
    for (const v of violations) console.error(`- ${v}`);
    process.exit(1);
  }
  console.log(`Hot-path fences OK (${manifest.fences.length} fences).`);
}

if (import.meta.main) {
  main();
}
