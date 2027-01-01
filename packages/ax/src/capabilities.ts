import type { Runtime } from '@nextrush/types';
import type { CapabilityContract } from './types';

const ALL_RUNTIMES: readonly Runtime[] = Object.freeze(['node', 'bun', 'deno', 'edge']);

function cap(
  id: string,
  access: CapabilityContract['access'],
  description: string,
  idempotent: boolean,
  sideEffects: readonly string[] = [],
  defaultMaxBytes?: number,
): CapabilityContract {
  return Object.freeze({
    schema: 'nextrush.capability.v1',
    id,
    pkg: '@nextrush/ax',
    surface: 'dev',
    access,
    description,
    inputSchema: Object.freeze({ type: 'object' }),
    outputSchema: Object.freeze({ type: 'object' }),
    sideEffects: Object.freeze([...sideEffects]),
    idempotent,
    cancellable: false,
    ...(defaultMaxBytes !== undefined ? { defaultMaxBytes } : {}),
    supportedRuntimes: ALL_RUNTIMES,
    stability: 'stable',
  });
}

export const CAPABILITIES: readonly CapabilityContract[] = Object.freeze([
  cap('tree', 'read-only', 'Return the route and mount tree for an Application without booting async extensions.', true),
  cap('inspect', 'read-only', 'Build a filtered nextrush.model.v1 ApplicationModel with explicit selectors and omitted[] tracking.', true),
  cap('middleware', 'read-only', 'List registered global and mounted middleware identities with epistemic state.', true),
  cap('doctor', 'read-only', 'Run static diagnostic checks and return a nextrush.doctor.v1 report.', true),
  cap('explain', 'read-only', 'Explain how a given HTTP method and path resolve against the route table (nextrush.explain.v1).', true),
  cap('context', 'read-only', 'Build a compact, token-budgeted agent context snapshot with explicit selectors.', true, [], 16_384),
  cap('trace', 'in-memory-exec', 'Execute a single in-process request and return nextrush.trace.v1 with attribution and redaction.', false, ['in-process-request'], 16_384),
  cap('withOverrides', 'read-only', 'Create a non-mutating Application wrapper that marks downstream trace/batch/receipt outputs with overridesUsed: true.', true),
  cap('batch', 'in-memory-exec', 'Execute a sequence of in-process requests with RFC-6265 cookie jar, assertions, and variable extraction (nextrush.batch.v1).', false, ['in-process-request']),
  cap('snapshot', 'read-only', 'Capture model + doctor plus optional GET probes only when probeGet: true is explicitly opted in.', true),
  cap('createReceipt', 'read-only', 'Create a verifiable nextrush.receipt.v1 summarizing PASS | FAIL | NOT_RUN | SKIPPED checks and model hashes.', true),
  cap('benchmark', 'in-memory-exec', 'Measure route throughput, R-7 latency percentiles with reliability quality, and bounded safety limits (nextrush.benchmark.v1).', false, ['in-process-request']),
  cap('inspectCompiledIR', 'read-only', 'Inspect compiled IR tiers, deopt reasons, and skipped optimizations (nextrush.compiler-report.v1).', true),
  cap('diffModels', 'read-only', 'Compare two ApplicationModel snapshots and report changed hashes and route diffs (nextrush.model-diff.v1).', true),
  cap('matrix', 'read-only', 'Build a compact JSON or markdown security posture matrix across routes (nextrush.matrix.v1).', true),
  cap('compareBenchmarks', 'read-only', 'Compare two nextrush.benchmark.v1 reports with Welch t-test and strict 5-state verdict precedence (nextrush.benchmark-diff.v1).', true),
]);
