import { execSync } from 'node:child_process';

import { DEFAULT_KEEP_ALIVE_TIMEOUT_MS, DEFAULT_SHUTDOWN_TIMEOUT_MS, DEFAULT_TIMEOUT_MS } from '@nextrush/runtime/core';

export function captureGitProvenance(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  try {
    const commit = execSync('git rev-parse HEAD', { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    const status = execSync('git status --porcelain', { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    return { commit, dirty: status.trim().length > 0 };
  } catch {
    return { commit: null, dirty: null };
  }
}

export function readGitInfo({ cwd = process.cwd(), short = true } = {}) {
  try {
    const revArg = short ? '--short HEAD' : 'HEAD';
    const commit = execSync(`git rev-parse ${revArg}`, { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    const branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    const dirty = execSync('git status --porcelain', { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim().length > 0;
    return { commit, branch, dirty };
  } catch {
    return { commit: 'unknown', branch: 'unknown', dirty: null };
  }
}

const DEFAULT_HOST = '0.0.0.0';

export function captureNextRushEffectiveOptions(passedOptions = {}) {
  return {
    timeout: passedOptions.timeout ?? DEFAULT_TIMEOUT_MS,
    keepAliveTimeout: passedOptions.keepAliveTimeout ?? DEFAULT_KEEP_ALIVE_TIMEOUT_MS,
    shutdownTimeout: passedOptions.shutdownTimeout ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
    host: passedOptions.host ?? DEFAULT_HOST,
  };
}

export function captureEffectiveServerOptions(server) {
  if (!server || typeof server.timeout === 'undefined') {
    return null;
  }
  return {
    timeout: server.timeout,
    keepAliveTimeout: server.keepAliveTimeout,
  };
}
