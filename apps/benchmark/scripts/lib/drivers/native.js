/**
 * Generic native binary driver adapter — enables plugging in future Rust/C++
 * load-generator binaries that emit normalized DriverResult JSON on stdout.
 */

import { execFile, execSync } from 'node:child_process';
import { promisify } from 'node:util';

import { hasTaskset } from '../system.js';
import { parseDuration } from '../time.js';

const execFileAsync = promisify(execFile);

export function createNativeDriver({ id, binary, buildArgs }) {
  return {
    id,
    binary,
    isAvailable() {
      try {
        execSync(`command -v ${binary}`, { stdio: 'ignore' });
        return true;
      } catch {
        return false;
      }
    },
    getVersion() {
      try {
        return execSync(`${binary} --version`, { encoding: 'utf8' }).trim();
      } catch {
        return `${binary} (not installed)`;
      }
    },
    async run(opts) {
      const durSec = parseDuration(opts.duration);
      const args = buildArgs(opts);
      let command = binary;
      let commandArgs = args;
      if (opts.pinCores && process.platform === 'linux' && hasTaskset()) {
        command = 'taskset';
        commandArgs = ['-c', String(opts.pinCores), binary, ...args];
      }
      const { stdout } = await execFileAsync(command, commandArgs, {
        encoding: 'utf8',
        timeout: (durSec + 20) * 1000,
        maxBuffer: 16 * 1024 * 1024,
      });
      const parsed = JSON.parse(stdout);
      return { driver: id, ...parsed };
    },
  };
}
