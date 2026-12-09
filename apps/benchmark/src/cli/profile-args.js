const DEFAULT_SERVER = 'node/nextrush-v4.js';
const DEFAULT_DURATION = '20s';

export function parseProfileArgs(args) {
  if (typeof args.scenario !== 'string' || args.scenario.length === 0) {
    throw new Error('--scenario is required (e.g. --scenario hello-world)');
  }

  return {
    scenario: args.scenario,
    server: typeof args.server === 'string' ? args.server : DEFAULT_SERVER,
    duration: typeof args.duration === 'string' ? args.duration : DEFAULT_DURATION,
    connections: args.connections ? Math.max(1, parseInt(String(args.connections), 10) || 64) : 64,
    heapSnapshot: args['heap-snapshot'] !== 'false',
    cpuProf: args['cpu-prof'] !== 'false',
  };
}
