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
}

export function formatCpuProfileJson(profile: CpuProfile): string {
  return JSON.stringify(profile);
}

function buildParentMap(nodes: readonly CpuProfileNode[]): Map<number, number> {
  const parentOf = new Map<number, number>();
  for (const node of nodes) {
    if (!node.children) continue;
    for (const childId of node.children) {
      if (!parentOf.has(childId)) {
        parentOf.set(childId, node.id);
      }
    }
  }
  return parentOf;
}

function accumulateHits(
  profile: CpuProfile,
  nodeMap: Map<number, CpuProfileNode>,
  parentOf: Map<number, number>,
): { selfHits: Map<number, number>; totalHits: Map<number, number>; totalSamples: number } {
  const selfHits = new Map<number, number>();
  const totalHits = new Map<number, number>();
  let totalSamples = 0;

  if (profile.samples && profile.samples.length > 0) {
    for (const sampleNodeId of profile.samples) {
      totalSamples++;
      selfHits.set(sampleNodeId, (selfHits.get(sampleNodeId) ?? 0) + 1);
      const visited = new Set<number>();
      let cur: number | undefined = sampleNodeId;
      while (cur !== undefined && !visited.has(cur)) {
        visited.add(cur);
        totalHits.set(cur, (totalHits.get(cur) ?? 0) + 1);
        cur = parentOf.get(cur);
      }
    }
    return { selfHits, totalHits, totalSamples };
  }

  for (const node of profile.nodes) {
    const hits = node.hitCount ?? 0;
    if (hits <= 0) continue;
    totalSamples += hits;
    selfHits.set(node.id, (selfHits.get(node.id) ?? 0) + hits);
    const visited = new Set<number>();
    let cur: number | undefined = node.id;
    while (cur !== undefined && !visited.has(cur) && nodeMap.has(cur)) {
      visited.add(cur);
      totalHits.set(cur, (totalHits.get(cur) ?? 0) + hits);
      cur = parentOf.get(cur);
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
  const nodeMap = new Map<number, CpuProfileNode>();
  for (const node of profile.nodes) {
    nodeMap.set(node.id, node);
  }

  const parentOf = buildParentMap(profile.nodes);
  const { selfHits, totalHits, totalSamples } = accumulateHits(profile, nodeMap, parentOf);

  const frames: ProfileHotFrame[] = [];
  for (const node of profile.nodes) {
    const self = selfHits.get(node.id) ?? 0;
    const total = totalHits.get(node.id) ?? 0;
    if (self === 0 && total === 0) continue;
    frames.push(toHotFrame(node, self, total, totalSamples));
  }

  const topSelfFrames = frames
    .filter((f) => f.selfHits > 0)
    .sort((a, b) => b.selfHits - a.selfHits || a.functionName.localeCompare(b.functionName))
    .slice(0, topN);

  const topTotalFrames = frames
    .filter((f) => f.totalHits > 0)
    .sort((a, b) => b.totalHits - a.totalHits || a.functionName.localeCompare(b.functionName))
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
