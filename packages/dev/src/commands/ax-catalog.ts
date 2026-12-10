export const AX_COMMANDS = [
  'tree',
  'routes',
  'middleware',
  'inspect',
  'doctor',
  'explain',
  'context',
  'request',
  'batch',
  'snapshot',
  'diff',
  'check',
  'benchmark',
  'docs',
  'search',
  'schema',
  'agent-init',
] as const;

export type AxCommand = (typeof AX_COMMANDS)[number];

export function isAxCommand(value: string): value is AxCommand {
  return (AX_COMMANDS as readonly string[]).includes(value);
}
