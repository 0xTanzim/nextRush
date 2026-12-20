import type {
  CpuProfile,
  CpuProfileNode,
  EventLoopDelaySnapshot,
  HeapStatsSnapshot,
  ProfileHotFrame,
  ProfileSummary,
  ProfilerDriverId,
} from './types';

export interface SummarizeProfileMeta {
  readonly driver: ProfilerDriverId;
  readonly runtime: string;
  readonly durationMs: number;
  readonly topN?: number;
  readonly heap?: HeapStatsSnapshot;
  readonly eventLoopDelayMs?: EventLoopDelaySnapshot;
  readonly traceId?: string;
  readonly spanId?: string;
}

export function formatCpuProfileJson(profile: CpuProfile): string {
  return JSON.stringify(profile);
}

function buildIndexAndParents(nodes: readonly CpuProfileNode[]): {
  nodeIndex: Map<number, number>;
  parentIdx: Int32Array;
} {
  const nodeIndex = new Map<number, number>();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node) {
      nodeIndex.set(node.id, i);
    }
  }
  const parentIdx = new Int32Array(nodes.length);
  parentIdx.fill(-1);
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node?.children) continue;
    for (const childId of node.children) {
      const cIdx = nodeIndex.get(childId);
      if (cIdx !== undefined && parentIdx[cIdx] === -1) {
        parentIdx[cIdx] = i;
      }
    }
  }
  return { nodeIndex, parentIdx };
}

function accumulateHits(
  profile: CpuProfile,
  nodeIndex: Map<number, number>,
  parentIdx: Int32Array,
): { selfHits: Int32Array; totalHits: Int32Array; totalSamples: number } {
  const len = profile.nodes.length;
  const selfHits = new Int32Array(len);
  const totalHits = new Int32Array(len);
  const visitedEpoch = new Int32Array(len);
  let epoch = 0;
  let totalSamples = 0;

  if (profile.samples && profile.samples.length > 0) {
    for (const sampleNodeId of profile.samples) {
      totalSamples++;
      const startIdx = nodeIndex.get(sampleNodeId);
      if (startIdx === undefined) continue;
      selfHits[startIdx] = (selfHits[startIdx] ?? 0) + 1;
      epoch++;
      if (epoch === 0x7fffffff) {
        visitedEpoch.fill(0);
        epoch = 1;
      }
      let cur = startIdx;
      while (cur !== -1 && visitedEpoch[cur] !== epoch) {
        visitedEpoch[cur] = epoch;
        totalHits[cur] = (totalHits[cur] ?? 0) + 1;
        cur = parentIdx[cur] ?? -1;
      }
    }
    return { selfHits, totalHits, totalSamples };
  }

  for (let i = 0; i < len; i++) {
    const node = profile.nodes[i];
    const hits = node?.hitCount ?? 0;
    if (hits <= 0) continue;
    totalSamples += hits;
    selfHits[i] = (selfHits[i] ?? 0) + hits;
    epoch++;
    if (epoch === 0x7fffffff) {
      visitedEpoch.fill(0);
      epoch = 1;
    }
    let cur = i;
    while (cur !== -1 && visitedEpoch[cur] !== epoch) {
      visitedEpoch[cur] = epoch;
      totalHits[cur] = (totalHits[cur] ?? 0) + hits;
      cur = parentIdx[cur] ?? -1;
    }
  }

  return { selfHits, totalHits, totalSamples };
}

function toHotFrame(
  node: CpuProfileNode,
  self: number,
  total: number,
  totalSamples: number,
): ProfileHotFrame {
  const denom = totalSamples > 0 ? totalSamples : 1;
  return {
    functionName: node.callFrame.functionName || '(anonymous)',
    url: node.callFrame.url || '(native)',
    lineNumber: node.callFrame.lineNumber,
    columnNumber: node.callFrame.columnNumber,
    selfHits: self,
    totalHits: total,
    selfPercent: Number(((self / denom) * 100).toFixed(2)),
    totalPercent: Number(((total / denom) * 100).toFixed(2)),
  };
}

export function summarizeCpuProfile(
  profile: CpuProfile,
  meta: SummarizeProfileMeta,
): ProfileSummary {
  const topN = Math.max(1, meta.topN ?? 15);
  const { nodeIndex, parentIdx } = buildIndexAndParents(profile.nodes);
  const { selfHits, totalHits, totalSamples } = accumulateHits(profile, nodeIndex, parentIdx);

  const frames: ProfileHotFrame[] = [];
  for (let i = 0; i < profile.nodes.length; i++) {
    const node = profile.nodes[i];
    if (!node) continue;
    const self = selfHits[i] ?? 0;
    const total = totalHits[i] ?? 0;
    if (self === 0 && total === 0) continue;
    frames.push(toHotFrame(node, self, total, totalSamples));
  }

  const topSelfFrames = frames
    .filter((f) => f.selfHits > 0)
    .sort((a, b) => b.selfHits - a.selfHits || (a.functionName < b.functionName ? -1 : a.functionName > b.functionName ? 1 : 0))
    .slice(0, topN);

  const topTotalFrames = frames
    .filter((f) => f.totalHits > 0)
    .sort((a, b) => b.totalHits - a.totalHits || (a.functionName < b.functionName ? -1 : a.functionName > b.functionName ? 1 : 0))
    .slice(0, topN);

  return {
    schemaVersion: '1.0',
    driver: meta.driver,
    runtime: meta.runtime,
    durationMs: meta.durationMs,
    totalSamples,
    topSelfFrames,
    topTotalFrames,
    ...(meta.heap ? { heap: meta.heap } : {}),
    ...(meta.eventLoopDelayMs ? { eventLoopDelayMs: meta.eventLoopDelayMs } : {}),
    ...(meta.traceId ? { traceId: meta.traceId } : {}),
    ...(meta.spanId ? { spanId: meta.spanId } : {}),
  };
}

function formatFrameTable(title: string, frames: readonly ProfileHotFrame[]): string {
  const lines = [
    `## ${title}`,
    '| Function | Location | Self % | Self Hits | Total % | Total Hits |',
    '|---|---|---:|---:|---:|---:|',
  ];
  if (frames.length === 0) {
    lines.push('| (none) | - | 0.00% | 0 | 0.00% | 0 |');
    return lines.join('\n');
  }
  for (const f of frames) {
    const loc = `${f.url}:${String(f.lineNumber + 1)}`;
    const fnName = f.functionName.replaceAll('|', '\\|');
    lines.push(
      `| \`${fnName}\` | \`${loc}\` | ${f.selfPercent.toFixed(2)}% | ${String(f.selfHits)} | ${f.totalPercent.toFixed(2)}% | ${String(f.totalHits)} |`,
    );
  }
  return lines.join('\n');
}

export function formatProfileMarkdown(summary: ProfileSummary): string {
  const sections: string[] = [
    `# NextRush CPU Profile (${summary.driver})`,
    `- **Runtime:** ${summary.runtime}`,
    `- **Duration:** ${String(summary.durationMs)} ms`,
    `- **Total Samples:** ${String(summary.totalSamples)}`,
  ];

  if (summary.heap) {
    const usedMb = (summary.heap.heapUsed / (1024 * 1024)).toFixed(2);
    const totalMb = (summary.heap.heapTotal / (1024 * 1024)).toFixed(2);
    sections.push(`- **Heap:** ${usedMb} MiB used / ${totalMb} MiB total`);
  }

  if (summary.eventLoopDelayMs) {
    sections.push(
      `- **Event Loop Delay:** p50=${summary.eventLoopDelayMs.p50Ms.toFixed(2)} ms, p99=${summary.eventLoopDelayMs.p99Ms.toFixed(2)} ms, max=${summary.eventLoopDelayMs.maxMs.toFixed(2)} ms`,
    );
  }

  sections.push('', formatFrameTable('Top Self-Time Frames', summary.topSelfFrames));
  sections.push('', formatFrameTable('Top Total-Time Frames', summary.topTotalFrames));

  return sections.join('\n');
}
