'use client';

import { Plus, Trash2 } from 'lucide-react';

export interface HeaderRow {
  readonly id: string;
  readonly enabled: boolean;
  readonly key: string;
  readonly value: string;
}

export function headersRecordToRows(headers: Readonly<Record<string, string>>): HeaderRow[] {
  const entries = Object.entries(headers);
  if (entries.length === 0) return [];
  return entries.map(([key, value], idx) => ({
    id: `hdr-${idx}-${key}`,
    enabled: true,
    key,
    value,
  }));
}

export function headerRowsToRecord(rows: readonly HeaderRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const key = row.key.trim().toLowerCase();
    if (!row.enabled || !key) continue;
    out[key] = row.value.trim();
  }
  return out;
}

export function HeaderKvEditor({
  rows,
  onChange,
}: {
  readonly rows: readonly HeaderRow[];
  readonly onChange: (rows: HeaderRow[]) => void;
}) {
  const update = (id: string, patch: Partial<HeaderRow>) => {
    onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const add = () => {
    onChange([
      ...rows,
      { id: `hdr-${Date.now()}`, enabled: true, key: '', value: '' },
    ]);
  };

  const remove = (id: string) => {
    onChange(rows.filter((row) => row.id !== id));
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-muted)]">
          Headers
        </span>
        <button
          type="button"
          onClick={add}
          className="ds-focus inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--ds-link)] hover:bg-[var(--ds-elevated)]"
        >
          <Plus className="size-3" aria-hidden="true" />
          Add
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[var(--ds-line)] px-2.5 py-2 text-[11px] text-[var(--ds-fg-subtle)]">
          No headers. Click Add to send Authorization or Origin.
        </p>
      ) : (
        <div className="space-y-1.5">
          {rows.map((row) => (
            <div key={row.id} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={row.enabled}
                aria-label={`Toggle header ${row.key || 'row'}`}
                onChange={(e) => update(row.id, { enabled: e.target.checked })}
                className="size-3.5 cursor-pointer accent-[var(--ds-brand-solid)]"
              />
              <input
                type="text"
                value={row.key}
                placeholder="authorization"
                aria-label="Header name"
                onChange={(e) => update(row.id, { key: e.target.value })}
                className="ds-focus h-8 min-w-0 flex-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[11px] text-[var(--ds-fg)]"
              />
              <input
                type="text"
                value={row.value}
                placeholder="Bearer token"
                aria-label="Header value"
                onChange={(e) => update(row.id, { value: e.target.value })}
                className="ds-focus h-8 min-w-0 flex-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[11px] text-[var(--ds-fg)]"
              />
              <button
                type="button"
                onClick={() => remove(row.id)}
                aria-label={`Remove header ${row.key || 'row'}`}
                className="ds-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--ds-fg-subtle)] hover:bg-[var(--ds-err-wash)] hover:text-[var(--ds-err-text)]"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
