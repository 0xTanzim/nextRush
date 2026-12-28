'use client';

export type RouteScanStatus = 'matched' | 'checked' | 'rejected' | 'skipped';

export interface RouteScanRow {
  readonly line: number;
  readonly pattern: string;
  readonly handler: string;
  readonly status: RouteScanStatus;
}

const STATUS_META: Record<
  RouteScanStatus,
  { readonly mark: string; readonly label: string; readonly color: string; readonly bg: string }
> = {
  matched: {
    mark: '*',
    label: 'match',
    color: 'var(--ds-ok-text)',
    bg: 'var(--ds-ok-wash)',
  },
  checked: {
    mark: '.',
    label: 'checked',
    color: 'var(--ds-fg-secondary)',
    bg: 'transparent',
  },
  rejected: {
    mark: 'x',
    label: 'rejected',
    color: 'var(--ds-err-text)',
    bg: 'var(--ds-err-wash)',
  },
  skipped: {
    mark: '-',
    label: 'skipped',
    color: 'var(--ds-fg-muted)',
    bg: 'transparent',
  },
};

export function LookupTraceCompare({
  trieLookups,
  flatChecks,
  rows,
  onSelectLine,
}: {
  readonly trieLookups: number;
  readonly flatChecks: number;
  readonly rows: readonly RouteScanRow[];
  readonly onSelectLine?: (line: number) => void;
}) {
  return (
    <div className="rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] p-2.5 font-mono text-[11px]">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 border-b border-[var(--ds-line-subtle)] pb-1.5">
        <span className="font-semibold text-[var(--ds-bun-text)]">
          Trie: {trieLookups} {trieLookups === 1 ? 'lookup' : 'lookups'}
        </span>
        <span className="tabular-nums text-[var(--ds-fg-muted)]">
          Flat scan: {flatChecks}/{rows.length} routes
        </span>
      </div>

      <ul className="space-y-0.5">
        {rows.map((row) => {
          const meta = STATUS_META[row.status];
          const content = (
            <>
              <span
                className="inline-flex w-3 shrink-0 justify-center font-bold"
                style={{ color: meta.color }}
                aria-hidden="true"
              >
                {meta.mark}
              </span>
              <span className="min-w-0 flex-1 truncate text-[var(--ds-fg)]">{row.pattern}</span>
              <span className="shrink-0 text-[10px] uppercase" style={{ color: meta.color }}>
                {meta.label}
              </span>
            </>
          );

          if (onSelectLine) {
            return (
              <li key={row.pattern}>
                <button
                  type="button"
                  onClick={() => onSelectLine(row.line)}
                  className="ds-focus flex min-h-6 w-full cursor-pointer items-center gap-2 rounded px-1.5 text-left transition-colors hover:bg-[var(--ds-elevated)]"
                  style={{
                    backgroundColor: meta.bg,
                  }}
                >
                  {content}
                </button>
              </li>
            );
          }

          return (
            <li
              key={row.pattern}
              className="flex min-h-6 items-center gap-2 rounded px-1.5"
              style={{
                backgroundColor: meta.bg,
              }}
            >
              {content}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
