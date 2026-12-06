import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = resolve(__dirname, '..', '..');
export const REPO_ROOT = resolve(ROOT_DIR, '..', '..');
export const CODE_DIRS = Object.freeze(['scripts', 'src', 'suites', 'catalog']);
export const SERVERS_DIR = join(ROOT_DIR, 'catalog', 'servers');
export const RESULTS_DIR = join(ROOT_DIR, 'results');
export const WRK_DIR = join(ROOT_DIR, 'wrk');
export const WRK_GENERATED_DIR = join(tmpdir(), 'nextrush-bench-wrk');
