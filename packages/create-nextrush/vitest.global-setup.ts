import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));

// Build once before parallel workers start so tsdown clean does not delete the bundle mid-test.
export default function setup(): void {
  const build = spawnSync('pnpm', ['build'], { cwd: packageRoot, stdio: 'pipe' });

  if (build.status !== 0) {
    throw new Error(`create-nextrush build failed:\n${build.stderr?.toString() ?? ''}`);
  }
}
