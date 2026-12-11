const INDENT = '  ';

export function renderPlainText(value: unknown): string {
  if (isPlainObject(value)) {
    const schema = value.schema;
    if (schema === 'nextrush.benchmark.v1') return renderBenchmarkTable(value);
    if (schema === 'nextrush.benchmark-diff.v1') return renderBenchmarkDiffTable(value);
    if (schema === 'nextrush.diff.v1') return renderDiffTable(value);
    if (schema === 'nextrush.receipt.v1') return renderReceiptTable(value);
    if (
      Array.isArray(value.routes) &&
      !('schema' in value) &&
      Object.keys(value).every((k) => k === 'routes' || k === 'omitted')
    ) {
      return renderRoutesTable(value.routes);
    }
  }
  return blockLines(value).join('\n');
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatTable(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = headers.map((h, idx) => {
    let max = h.length;
    for (const row of rows) {
      const cell = row[idx] ?? '';
      if (cell.length > max) max = cell.length;
    }
    return max;
  });
  const padRow = (cols: readonly string[]) =>
    cols.map((c, idx) => c.padEnd(widths[idx] ?? c.length)).join('  ').trimEnd();
  const divider = widths.map((w) => '-'.repeat(w)).join('  ');
  return [padRow(headers), divider, ...rows.map(padRow)].join('\n');
}

function fmtNum(value: unknown, decimals = 1): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(decimals) : '-';
}

function fmtCell(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function renderBenchmarkTable(report: Readonly<Record<string, unknown>>): string {
  const routes = Array.isArray(report.routes) ? (report.routes as Record<string, unknown>[]) : [];
  const header = `Benchmark (${fmtCell(report.executionMode, 'unknown')}, gateEligible=${String(report.releaseGateEligible === true)})`;
  if (routes.length === 0) return `${header}\n(no routes measured)`;
  const rows = routes.map((r) => {
    const lat = isPlainObject(r.latency) ? r.latency : {};
    const lq = isPlainObject(r.latencyQuality) ? r.latencyQuality : {};
    const rel = isPlainObject(lq.reliable) ? lq.reliable : {};
    const qual = isPlainObject(r.quality) ? r.quality : {};
    const p99Str = `${fmtNum(lat.p99Ms, 2)}ms${rel.p99 === false ? ' (!)' : ''}`;
    return [
      fmtCell(r.method),
      fmtCell(r.path),
      fmtNum(r.rps, 0),
      `${fmtNum(lat.p50Ms, 2)}ms`,
      `${fmtNum(lat.p95Ms, 2)}ms`,
      p99Str,
      fmtCell(r.errors, '0'),
      fmtCell(qual.confidence, '-'),
    ];
  });
  return `${header}\n${formatTable(['METHOD', 'PATH', 'RPS', 'P50', 'P95', 'P99', 'ERR', 'CONFIDENCE'], rows)}`;
}

function renderBenchmarkDiffTable(diff: Readonly<Record<string, unknown>>): string {
  const routes = Array.isArray(diff.routes) ? (diff.routes as Record<string, unknown>[]) : [];
  const header = `Benchmark Diff — Verdict: ${fmtCell(diff.verdict, 'UNKNOWN')} (comparable=${String(diff.comparable === true)}, gateEligible=${String(diff.releaseGateEligible === true)})`;
  if (routes.length === 0) return `${header}\n(no shared routes)`;
  const rows = routes.map((r) => {
    const delta = typeof r.deltaPct === 'number' && Number.isFinite(r.deltaPct)
      ? `${r.deltaPct >= 0 ? '+' : ''}${r.deltaPct.toFixed(1)}%`
      : '-';
    return [
      fmtCell(r.method),
      fmtCell(r.path),
      fmtNum(r.beforeRps, 0),
      fmtNum(r.afterRps, 0),
      delta,
      fmtNum(r.pValue, 3),
      fmtCell(r.verdict),
    ];
  });
  return `${header}\n${formatTable(['METHOD', 'PATH', 'BEFORE RPS', 'AFTER RPS', 'DELTA', 'P-VAL', 'VERDICT'], rows)}`;
}

function renderDiffTable(diff: Readonly<Record<string, unknown>>): string {
  const lines: string[] = [
    `Diff (${fmtCell(diff.mode, 'live-git')}, base=${fmtCell(diff.base, '-')}, changed=${String(diff.changed === true)})`,
  ];
  const routes = isPlainObject(diff.routes) ? diff.routes : undefined;
  const added = routes && Array.isArray(routes.added) ? (routes.added as string[]) : [];
  const removed = routes && Array.isArray(routes.removed) ? (routes.removed as string[]) : [];
  if (added.length > 0 || removed.length > 0) {
    const rows = [
      ...added.map((r) => ['ADDED', r]),
      ...removed.map((r) => ['REMOVED', r]),
    ];
    lines.push(formatTable(['CHANGE', 'ROUTE'], rows));
  }
  const respDiffs = Array.isArray(diff.responseDiffs) ? (diff.responseDiffs as Record<string, unknown>[]) : [];
  if (respDiffs.length > 0) {
    const rows = respDiffs.map((d) => [
      fmtCell(d.path),
      `${fmtCell(d.beforeStatus, '-')} -> ${fmtCell(d.afterStatus, '-')}`,
      String(d.bodyChanged === true),
      String(d.headersChanged === true),
      Array.isArray(d.nonDeterministicFields) ? String(d.nonDeterministicFields.length) : '0',
    ]);
    lines.push(formatTable(['PATH', 'STATUS', 'BODY DIFF', 'HEADERS DIFF', 'NON-DET FIELDS'], rows));
  }
  return lines.join('\n');
}

function renderReceiptTable(receipt: Readonly<Record<string, unknown>>): string {
  const checks = Array.isArray(receipt.checks) ? (receipt.checks as Record<string, unknown>[]) : [];
  const header = `Check Receipt — ok=${String(receipt.ok === true)}`;
  if (checks.length === 0) return header;
  const rows = checks.map((c) => [
    fmtCell(c.id),
    fmtCell(c.status),
    fmtCell(c.reason),
  ]);
  return `${header}\n${formatTable(['CHECK', 'STATUS', 'REASON'], rows)}`;
}

function renderRoutesTable(routes: readonly unknown[]): string {
  const items = routes.filter(isPlainObject);
  if (items.length === 0) return '(no routes)';
  const rows = items.map((r) => [
    fmtCell(r.method),
    fmtCell(r.path),
    fmtCell(r.state),
  ]);
  return formatTable(['METHOD', 'PATH', 'STATE'], rows);
}

function isBlock(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\n');
  if (Array.isArray(value)) return value.length > 0;
  return isPlainObject(value) && Object.keys(value).length > 0;
}

function scalar(value: unknown): string {
  if (typeof value === 'string') return value === '' ? '""' : value;
  return toJson(value) ?? String(value);
}

function toJson(value: unknown): string | undefined {
  return JSON.stringify(value);
}

function indent(lines: readonly string[]): string[] {
  return lines.map((line) => `${INDENT}${line}`);
}

function blockLines(value: unknown): string[] {
  if (typeof value === 'string' && value.includes('\n')) return value.split('\n');
  if (Array.isArray(value)) return arrayLines(value);
  if (isPlainObject(value) && Object.keys(value).length > 0) return objectLines(value);
  return [scalar(value)];
}

function arrayLines(items: readonly unknown[]): string[] {
  return items.flatMap((item) => {
    const [first = '', ...rest] = isBlock(item) ? blockLines(item) : [scalar(item)];
    return [`- ${first}`, ...indent(rest)];
  });
}

function objectLines(record: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(record).flatMap(([key, child]) => {
    if (child === undefined) return [];
    if (!isBlock(child)) return [`${key}: ${scalar(child)}`];
    return [`${key}:`, ...indent(blockLines(child))];
  });
}
