/// <reference types="node" />

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

interface PackageManifest {
  readonly name?: string;
  readonly private?: boolean;
  readonly exports?: unknown;
  readonly main?: string;
  readonly types?: string;
}

interface PackageTarget {
  readonly name: string;
  readonly dir: string;
  readonly hasTypes: boolean;
}

async function discoverPublicPackages(rootDir: string): Promise<PackageTarget[]> {
  const results: PackageTarget[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.turbo') {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.name === 'package.json') {
        const raw = await readFile(fullPath, 'utf8');
        const manifest = JSON.parse(raw) as PackageManifest;
        if (manifest.private === true || !manifest.name) {
          continue;
        }
        const hasTypes = Boolean(manifest.types || manifest.exports);
        results.push({ name: manifest.name, dir, hasTypes });
      }
    }
  }

  await walk(rootDir);
  results.sort((a, b) => a.name.localeCompare(b.name));
  return results;
}

async function runTool(bin: string, args: readonly string[], cwd: string): Promise<string | null> {
  try {
    await execFileAsync(bin, [...args], {
      cwd,
      maxBuffer: 10 * 1024 * 1024,
    });
    return null;
  } catch (err: unknown) {
    const error = err as { stdout?: string; stderr?: string; message?: string };
    const output = [error.stdout, error.stderr].filter(Boolean).join('\n').trim();
    return output || error.message || String(err);
  }
}

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const packagesDir = path.join(repoRoot, 'packages');
  const binDir = path.join(repoRoot, 'node_modules', '.bin');
  const publintBin = path.join(binDir, 'publint');
  const attwBin = path.join(binDir, 'attw');

  const targets = await discoverPublicPackages(packagesDir);
  const failures: Array<{ name: string; tool: string; output: string }> = [];

  const concurrency = 8;
  let index = 0;

  async function worker(): Promise<void> {
    while (index < targets.length) {
      const current = targets[index++];
      if (!current) break;

      const publintErr = await runTool(publintBin, ['--strict', current.dir], repoRoot);
      if (publintErr) {
        failures.push({ name: current.name, tool: 'publint', output: publintErr });
      }

      if (current.hasTypes) {
        const attwErr = await runTool(
          attwBin,
          ['--pack', current.dir, '--profile', 'esm-only', '--no-emoji'],
          repoRoot
        );
        if (attwErr) {
          failures.push({ name: current.name, tool: 'attw', output: attwErr });
        }
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (failures.length > 0) {
    console.error(`Package exports validation failed (${failures.length} issue(s) across ${targets.length} packages):\n`);
    for (const f of failures) {
      console.error(`--- ${f.name} [${f.tool}] ---`);
      console.error(f.output);
      console.error('');
    }
    process.exit(1);
  }

  console.log(`Package exports validation passed: ${targets.length} public packages verified with publint + attw.`);
}

await main();
