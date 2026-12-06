import { NODE_SERVER_FLAGS } from '../../catalog/constants.js';

export const DEFAULT_RUNTIME = 'node';

export const RUNTIME_CAPABILITY_DEFAULTS = Object.freeze({
  traceGc: false,
  inspect: false,
  cpuProfile: false,
});

const nodeRuntime = Object.freeze({
  id: 'node',
  capabilities: Object.freeze({ traceGc: true, inspect: true, cpuProfile: true }),
  launch(serverPath, { traceGc = false, inspectPort = null, cpuProfDir = null } = {}) {
    const args = [...NODE_SERVER_FLAGS];
    if (traceGc) args.push('--trace-gc');
    if (inspectPort) args.push(`--inspect=${inspectPort}`);
    if (cpuProfDir) args.push('--cpu-prof', `--cpu-prof-dir=${cpuProfDir}`);
    args.push(serverPath);
    return { command: 'node', args };
  },
});

const bunRuntime = Object.freeze({
  id: 'bun',
  capabilities: RUNTIME_CAPABILITY_DEFAULTS,
  doctor: Object.freeze({ binary: 'bun', purpose: 'Bun targets' }),
  launch: (serverPath) => ({ command: 'bun', args: ['run', serverPath] }),
});

const denoRuntime = Object.freeze({
  id: 'deno',
  capabilities: RUNTIME_CAPABILITY_DEFAULTS,
  doctor: Object.freeze({ binary: 'deno', purpose: 'Deno targets' }),
  launch: (serverPath) => ({ command: 'deno', args: ['run', '--allow-all', '--quiet', serverPath] }),
});

const binaryRuntime = Object.freeze({
  id: 'binary',
  capabilities: RUNTIME_CAPABILITY_DEFAULTS,
  launch: (serverPath) => ({ command: serverPath, args: [] }),
});

export const RUNTIME_REGISTRY = {};

export function registerRuntime(runtime, { replace = false } = {}) {
  if (typeof runtime?.id !== 'string' || runtime.id === '' || typeof runtime.launch !== 'function') {
    throw new Error('Runtime must provide { id, launch(serverPath, options) }');
  }
  if (Object.hasOwn(RUNTIME_REGISTRY, runtime.id) && !replace) {
    throw new Error(`Runtime "${runtime.id}" is already registered; pass { replace: true } to override it`);
  }
  RUNTIME_REGISTRY[runtime.id] = runtime;
}

export function unregisterRuntime(id) {
  delete RUNTIME_REGISTRY[id];
}

for (const runtime of [nodeRuntime, bunRuntime, denoRuntime, binaryRuntime]) registerRuntime(runtime);

export function runtimeIds() {
  return Object.keys(RUNTIME_REGISTRY);
}

export function getRuntime(id) {
  const runtime = RUNTIME_REGISTRY[id];
  if (!runtime) {
    throw new Error(`Unknown runtime "${id}". Available: ${runtimeIds().join(', ')}`);
  }
  return runtime;
}

export function runtimeCapabilities(id) {
  return Object.freeze({ ...RUNTIME_CAPABILITY_DEFAULTS, ...(RUNTIME_REGISTRY[id]?.capabilities ?? {}) });
}

export function runtimeOf(target) {
  return target?.runtime ?? DEFAULT_RUNTIME;
}

export function runtimeForServerFile(serverFile) {
  const [first] = String(serverFile).split('/');
  return Object.hasOwn(RUNTIME_REGISTRY, first) ? first : DEFAULT_RUNTIME;
}

export function doctorRuntimeSpecs() {
  return Object.values(RUNTIME_REGISTRY)
    .filter((runtime) => runtime.doctor?.binary)
    .map((runtime) => ({ id: runtime.id, ...runtime.doctor }));
}
