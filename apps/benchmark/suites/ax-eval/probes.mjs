import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../../../..');
export const DEV_BIN = path.join(REPO_ROOT, 'packages/dev/bin/nextrush.js');

export function withFunctionalFixture(run) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nr-ax-eval-'));
  try {
    mkdirSync(path.join(dir, 'node_modules'));
    symlinkSync(path.join(REPO_ROOT, 'packages/nextrush'), path.join(dir, 'node_modules', 'nextrush'), 'dir');
    const entry = path.join(dir, 'app.mjs');
    writeFileSync(
      entry,
      "import { createApp } from 'nextrush';\nexport const app = createApp();\napp.get('/ping', (c) => c.json({ ok: true }));\n",
    );
    return run({ dir, entry });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function probeCliInspect({ dir, entry }) {
  const result = spawnSync(process.execPath, [DEV_BIN, 'inspect', '--entry', entry], {
    cwd: dir,
    encoding: 'utf8',
  });
  const stdout = result.stdout ?? '';
  const envelope = parseJson(stdout);
  const pass =
    result.status === 0 &&
    envelope?.schema === 'nextrush.cli.v1' &&
    envelope.ok === true &&
    envelope.data?.schema === 'nextrush.model.v1';
  return { pass, status: result.status, stdout };
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
