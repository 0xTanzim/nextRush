import { median, percentile } from '../core/stats.js';

export function parseTraceGcOutput(stderrText, totalRequests = 0) {
  const events = [];
  let malformedEvents = 0;
  for (const rawLine of String(stderrText ?? '').split('\n')) {
    const gcJsonMarker = rawLine.indexOf('GC: {');
    if (gcJsonMarker >= 0) {
      try {
        const obj = JSON.parse(rawLine.slice(gcJsonMarker + 4));
        const pauseMs = Number(obj.pause);
        const allocatedRaw = obj.allocated === undefined ? 0 : Number(obj.allocated);
        const promotedRaw = obj.promoted === undefined ? 0 : Number(obj.promoted);
        if (
          Number.isFinite(pauseMs) &&
          pauseMs >= 0 &&
          Number.isFinite(allocatedRaw) &&
          allocatedRaw >= 0 &&
          Number.isFinite(promotedRaw) &&
          promotedRaw >= 0
        ) {
          const kind = obj.gc === 's' ? 'Scavenge' : obj.gc === 'mc' ? 'Mark-Compact' : String(obj.gc || 'GC');
          events.push({
            type: kind,
            pauseMs,
            allocatedBytes: allocatedRaw,
            promotedBytes: promotedRaw,
            reason: obj.reason || '',
          });
        } else {
          malformedEvents++;
        }
        continue;
      } catch {
        malformedEvents++;
      }
    }
    const textMatch =
      /^\[\d+:[^\]]*\]\s+\d+\s+ms:\s+(Scavenge|Mark-Compact|Mark-compact|MinorGC|MajorGC)\s+[\d.]+\s+\([\d.]+\)\s+->\s+[\d.]+\s+\([\d.]+\)\s+MB,(?:\s+pooled:\s+[\d.]+\s+MB,)?\s+([\d.]+)/.exec(
        rawLine
      );
    if (textMatch) {
      events.push({
        type: textMatch[1],
        pauseMs: parseFloat(textMatch[2]),
        allocatedBytes: 0,
        promotedBytes: 0,
        reason: '',
      });
    }
  }

  const pauses = events.map((e) => e.pauseMs).sort((a, b) => a - b);
  let minorCount = 0;
  let majorCount = 0;
  let minorPauseMs = 0;
  let majorPauseMs = 0;
  let totalAllocatedBytes = 0;
  let totalPromotedBytes = 0;
  for (const ev of events) {
    totalAllocatedBytes += ev.allocatedBytes || 0;
    totalPromotedBytes += ev.promotedBytes || 0;
    if (ev.type === 'Scavenge' || ev.type === 'MinorGC') {
      minorCount++;
      minorPauseMs += ev.pauseMs;
    } else {
      majorCount++;
      majorPauseMs += ev.pauseMs;
    }
  }

  const bytesAllocatedPerReq =
    totalRequests > 0 && totalAllocatedBytes > 0
      ? Math.round((totalAllocatedBytes / totalRequests) * 10) / 10
      : null;
  const bytesPromotedPerReq =
    totalRequests > 0 && totalPromotedBytes > 0
      ? Math.round((totalPromotedBytes / totalRequests) * 10) / 10
      : null;

  return {
    totalEvents: events.length,
    minorCount,
    majorCount,
    totalPauseMs: Math.round((minorPauseMs + majorPauseMs) * 100) / 100,
    minorPauseMs: Math.round(minorPauseMs * 100) / 100,
    majorPauseMs: Math.round(majorPauseMs * 100) / 100,
    p50PauseMs: pauses.length ? Math.round(median(pauses) * 1000) / 1000 : null,
    p99PauseMs: pauses.length ? Math.round(percentile(pauses, 99) * 1000) / 1000 : null,
    maxPauseMs: pauses.length ? Math.round(pauses[pauses.length - 1] * 1000) / 1000 : null,
    totalAllocatedBytes,
    totalPromotedBytes,
    bytesAllocatedPerReq,
    bytesPromotedPerReq,
    malformedEvents,
  };
}

export function parseSmapsRollup(text) {
  const out = {};
  for (const line of String(text ?? '').split('\n')) {
    const match = /^([A-Za-z_]+):\s+(\d+)\s+kB/.exec(line.trim());
    if (!match) continue;
    out[match[1]] = Number(match[2]);
  }
  if (Object.keys(out).length === 0) return null;
  const privateCleanKb = out.Private_Clean ?? null;
  const privateDirtyKb = out.Private_Dirty ?? null;
  const ussKb =
    privateCleanKb !== null && privateDirtyKb !== null ? privateCleanKb + privateDirtyKb : null;
  return {
    rssKb: out.Rss ?? null,
    pssKb: out.Pss ?? null,
    privateCleanKb,
    privateDirtyKb,
    ussKb,
    anonymousKb: out.Anonymous ?? null,
    swapKb: out.Swap ?? null,
  };
}

export function parseStraceSummary(stderrText, totalRequests = 0) {
  const syscalls = [];
  let totalCalls = 0;
  let totalSeconds = 0;
  let totalErrors = 0;

  for (const rawLine of String(stderrText ?? '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%') || line.startsWith('---')) continue;
    const totalMatch = /^100\.00\s+([\d.]+)\s+[\d.]+\s+(\d+)\s+(?:(\d+)\s+)?total$/.exec(line);
    if (totalMatch) {
      totalSeconds = Number(totalMatch[1]);
      totalCalls = Number(totalMatch[2]);
      totalErrors = totalMatch[3] ? Number(totalMatch[3]) : 0;
      continue;
    }
    const rowMatch = /^([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\d+)\s+(?:(\d+)\s+)?(\S+)$/.exec(line);
    if (!rowMatch) continue;
    const calls = Number(rowMatch[4]);
    syscalls.push({
      syscall: rowMatch[6],
      pctTime: Number(rowMatch[1]),
      seconds: Number(rowMatch[2]),
      usecsPerCall: Number(rowMatch[3]),
      calls,
      errors: rowMatch[5] ? Number(rowMatch[5]) : 0,
      callsPerReq: totalRequests > 0 ? Math.round((calls / totalRequests) * 1000) / 1000 : null,
    });
  }

  return {
    totalCalls,
    totalSeconds,
    totalErrors,
    syscallsPerReq: totalRequests > 0 ? Math.round((totalCalls / totalRequests) * 1000) / 1000 : null,
    top: syscalls.slice(0, 12),
  };
}

export function parsePidstatWait(stdoutText) {
  let lastAvg = null;
  for (const rawLine of String(stdoutText ?? '').split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('Average:')) continue;
    const cols = line.split(/\s+/);
    if (cols.length >= 5) {
      const cswch = Number(cols[3]);
      const nvcswch = Number(cols[4]);
      if (Number.isFinite(cswch) && Number.isFinite(nvcswch)) {
        lastAvg = { cswchPerSec: cswch, nvcswchPerSec: nvcswch };
      }
    }
  }
  return lastAvg;
}

function cleanMdCell(cell) {
  return cell.trim().replace(/^`|`$/g, '').replace(/\\\|/g, '|').replace(/\\`/g, '`');
}

export function parseCpuProfileMarkdown(mdText) {
  const lines = String(mdText ?? '').split('\n');
  const hotspots = [];
  let mode = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('| Rank | Function | Self% | Cum% |')) {
      mode = 'pprof';
      continue;
    }
    if (line.startsWith('| Self% | Self | Total% | Total | Function |')) {
      mode = 'bun';
      continue;
    }
    if (!mode || !line.startsWith('|')) {
      if (mode && line === '') mode = null;
      continue;
    }
    if (/^\|[-\s:|]+\|$/.test(line)) continue;
    const cols = line.split('|').slice(1, -1).map(cleanMdCell);
    if (mode === 'pprof' && cols.length >= 5) {
      hotspots.push({
        name: cols[1],
        selfPct: parseFloat(cols[2]) || 0,
        totalPct: parseFloat(cols[3]) || 0,
        location: cols[4],
      });
    } else if (mode === 'bun' && cols.length >= 6) {
      hotspots.push({
        name: cols[4],
        selfPct: parseFloat(cols[0]) || 0,
        totalPct: parseFloat(cols[2]) || 0,
        location: cols[5],
      });
    }
  }

  return hotspots;
}

export function summarizeV8CpuProfileJson(profile) {
  const nodes = new Map();
  for (const n of profile?.nodes ?? []) {
    nodes.set(n.id, { node: n, hits: n.hitCount || 0 });
  }
  let totalHits = 0;
  for (const entry of nodes.values()) totalHits += entry.hits;
  if (totalHits === 0 && Array.isArray(profile?.samples)) {
    for (const id of profile.samples) {
      const entry = nodes.get(id);
      if (entry) {
        entry.hits += 1;
        totalHits += 1;
      }
    }
  }
  if (totalHits === 0) return [];

  const grouped = new Map();
  for (const { node, hits } of nodes.values()) {
    if (hits === 0) continue;
    const cf = node.callFrame || {};
    const name = cf.functionName || '(anonymous)';
    const url = cf.url ? cf.url.split('/').pop() : '<native>';
    const loc = cf.lineNumber !== undefined ? `${url}:${cf.lineNumber + 1}` : url;
    const key = `${name}@@${loc}`;
    const prev = grouped.get(key) ?? { name, location: loc, hits: 0 };
    prev.hits += hits;
    grouped.set(key, prev);
  }

  return [...grouped.values()]
    .map((g) => ({
      name: g.name,
      location: g.location,
      selfPct: Math.round((g.hits / totalHits) * 1000) / 10,
      totalPct: null,
    }))
    .sort((a, b) => b.selfPct - a.selfPct)
    .slice(0, 20);
}

export function parseDeoptLog(stdoutText) {
  let deoptCount = 0;
  let bailoutCount = 0;
  const reasons = new Map();
  for (const line of String(stdoutText ?? '').split('\n')) {
    if (/\[deoptimizing/i.test(line)) {
      deoptCount++;
      const reasonMatch = /reason:\s*([^,\]]+)/i.exec(line);
      const r = reasonMatch ? reasonMatch[1].trim() : 'unknown';
      reasons.set(r, (reasons.get(r) ?? 0) + 1);
    } else if (/\[bailout/i.test(line)) {
      bailoutCount++;
    }
  }
  return {
    deoptCount,
    bailoutCount,
    topReasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([reason, count]) => ({ reason, count })),
  };
}

export function computeDifferentialHotspots(beforeList = [], afterList = []) {
  const beforeMap = new Map();
  const afterMap = new Map();
  const keyOf = (h) => `${h.name}\0${h.location || ''}`;

  for (const h of beforeList) {
    const k = keyOf(h);
    beforeMap.set(k, (beforeMap.get(k) ?? 0) + (Number(h.selfPct) || 0));
  }
  for (const h of afterList) {
    const k = keyOf(h);
    afterMap.set(k, (afterMap.get(k) ?? 0) + (Number(h.selfPct) || 0));
  }

  const allKeys = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  const rows = [];
  for (const k of allKeys) {
    const [name, location] = k.split('\0');
    const beforePct = Math.round((beforeMap.get(k) ?? 0) * 10) / 10;
    const afterPct = Math.round((afterMap.get(k) ?? 0) * 10) / 10;
    const deltaPct = Math.round((afterPct - beforePct) * 10) / 10;
    const direction = beforePct === 0 ? 'NEW' : afterPct === 0 ? 'GONE' : deltaPct > 0.2 ? 'RED' : deltaPct < -0.2 ? 'BLUE' : 'FLAT';
    rows.push({ name, location, beforePct, afterPct, deltaPct, direction });
  }

  return rows.sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct));
}

export function parseFoldedStacks(foldedText, limit = 20) {
  const selfCounts = new Map();
  const totalCounts = new Map();
  let grandTotal = 0;

  for (const rawLine of String(foldedText ?? '').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const sep = line.lastIndexOf(' ');
    if (sep <= 0) continue;
    const count = Number(line.slice(sep + 1));
    if (!Number.isFinite(count) || count <= 0) continue;
    const frames = line.slice(0, sep).split(';').filter(Boolean);
    if (frames.length === 0) continue;
    grandTotal += count;
    const leaf = frames[frames.length - 1];
    selfCounts.set(leaf, (selfCounts.get(leaf) ?? 0) + count);
    const seen = new Set();
    for (const frame of frames) {
      if (seen.has(frame)) continue;
      seen.add(frame);
      totalCounts.set(frame, (totalCounts.get(frame) ?? 0) + count);
    }
  }

  if (grandTotal === 0) return [];
  const pct = (v) => Math.round((v / grandTotal) * 1000) / 10;
  return [...totalCounts.keys()]
    .map((name) => ({
      name,
      selfPct: pct(selfCounts.get(name) ?? 0),
      totalPct: pct(totalCounts.get(name) ?? 0),
      location: 'folded',
    }))
    .sort((a, b) => b.selfPct - a.selfPct || b.totalPct - a.totalPct || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export function parseHwlocSummary(consoleText) {
  const text = String(consoleText ?? '');
  if (!text.trim()) return null;
  const cores = (text.match(/\bCore L#\d+/g) ?? []).length;
  const pus = (text.match(/\bPU L#\d+/g) ?? []).length;
  const matchKb = (level) => {
    const m = new RegExp(`\\b${level} L#\\d+ \\((\\d+(?:\\.\\d+)?)(KB|MB|GB)\\)`).exec(text);
    if (!m) return null;
    const val = Number(m[1]);
    if (!Number.isFinite(val)) return null;
    if (m[2] === 'GB') return Math.round(val * 1024 * 1024);
    if (m[2] === 'MB') return Math.round(val * 1024);
    return Math.round(val);
  };
  return {
    cores: cores || null,
    pus: pus || null,
    l1dKb: matchKb('L1d'),
    l1iKb: matchKb('L1i'),
    l2Kb: matchKb('L2'),
    l3Kb: matchKb('L3'),
  };
}
