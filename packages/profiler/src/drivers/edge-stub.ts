import type {
  ProfileCaptureOptions,
  ProfilerDriver,
  UnsupportedProfileResult,
} from '../types';

export function createEdgeStubDriver(runtime: string): ProfilerDriver {
  const unsupported = (): UnsupportedProfileResult => ({
    supported: false,
    reason: 'EPHEMERAL_EDGE_ISOLATE',
    runtime,
    driver: 'none',
    recommendation:
      'Edge isolates are ephemeral and do not expose V8/JSC CPU or heap profilers. Use @nextrush/telemetry for request/TTFT timing and @nextrush/otel for distributed tracing.',
  });

  return {
    id: 'none',
    supported: false,
    captureCpuProfile(_options?: ProfileCaptureOptions): Promise<UnsupportedProfileResult> {
      return Promise.resolve(unsupported());
    },
    sampleHeapStats(): Promise<undefined> {
      return Promise.resolve(undefined);
    },
  };
}
