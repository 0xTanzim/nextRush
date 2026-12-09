import { logWarn } from '../core/logging.js';
import { hasTaskset } from './system.js';

export function wrapWithTaskset(
  command,
  args,
  pinCores,
  { platform = process.platform, taskset = hasTaskset, warn = logWarn, label = 'CPU' } = {}
) {
  if (!pinCores) return { command, args, pinned: false };
  if (platform === 'linux' && taskset()) {
    return { command: 'taskset', args: ['-c', String(pinCores), command, ...args], pinned: true };
  }
  warn(`${label} pinning requested but taskset is unavailable (or non-Linux) — running unpinned.`);
  return { command, args, pinned: false };
}
