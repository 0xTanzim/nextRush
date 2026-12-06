import { spawnSync } from 'node:child_process';

const PLAIN_COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

export function hasBinary(name) {
  if (typeof name !== 'string' || !PLAIN_COMMAND_NAME.test(name)) return false;
  return spawnSync('sh', ['-c', 'command -v "$1"', 'sh', name], { stdio: 'ignore' }).status === 0;
}
