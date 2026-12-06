import type { RuntimeCapabilities } from '@nextrush/types';

import type { TelemetrySink } from '../core/types';
import type { CgroupAndMemorySnapshot } from './cgroup';

export type TransportMode = 'inline' | 'worker' | 'shared-worker-pool';

export interface TopologyResolutionOptions {
  readonly mode?: 'auto' | TransportMode;
  readonly sinks?: readonly TelemetrySink[];
  readonly sharedWorkerHub?: unknown;
  readonly multiProcessReusePort?: boolean;
}

const MIN_WORKER_CGROUP_MEMORY_MB = 512;
const MIN_WORKER_CGROUP_CPU_QUOTA = 2.0;

export function resolveTransportMode(
  options: TopologyResolutionOptions,
  caps: RuntimeCapabilities,
  cgroup?: Pick<CgroupAndMemorySnapshot, 'memoryMaxMb' | 'cpuQuota'>,
): TransportMode {
  if (!caps.workers || !caps.sharedArrayBuffer) {
    return 'inline';
  }

  const requested = options.mode ?? 'auto';
  if (requested !== 'auto') {
    return requested;
  }

  if (options.sharedWorkerHub !== undefined) {
    return 'shared-worker-pool';
  }

  if (!options.sinks || options.sinks.length === 0) {
    return 'inline';
  }

  if (cgroup?.memoryMaxMb !== undefined && cgroup.memoryMaxMb < MIN_WORKER_CGROUP_MEMORY_MB) {
    return 'inline';
  }

  if (cgroup?.cpuQuota !== undefined && cgroup.cpuQuota < MIN_WORKER_CGROUP_CPU_QUOTA) {
    return 'inline';
  }

  if (options.multiProcessReusePort === true) {
    return 'inline';
  }

  return 'worker';
}
