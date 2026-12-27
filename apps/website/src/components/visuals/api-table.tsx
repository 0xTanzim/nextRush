'use client';

import { Hash, Search } from 'lucide-react';
import { useMemo, useState } from 'react';

export interface ApiMemberRow {
  readonly name: string;
  readonly type: string;
  readonly defaultValue?: string;
  readonly required?: boolean;
  readonly deprecated?: boolean;
  readonly behavior: string;
  readonly anchor?: string;
}

export function ApiTable({
  title,
  rows,
  caption,
  track,
}: {
  readonly title?: string;
  readonly rows: readonly ApiMemberRow[];
  readonly caption?: string;
  readonly track?: 'fn' | 'cls' | 'shared';
}) {
  const [query, setQuery] = useState('');
  const showFilter = rows.length >= 8;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (row) =>
        row.name.toLowerCase().includes(q) ||
        row.type.toLowerCase().includes(q) ||
        row.behavior.toLowerCase().includes(q),
    );
  }, [rows, query]);

  const trackBadge =
    track === 'fn'
      ? {
          text: 'ƒ Functional',
          bg: 'var(--ds-fn-wash)',
          fg: 'var(--ds-fn-text)',
          bd: 'var(--ds-fn-border)',
        }
      : track === 'cls'
        ? {
            text: '@ Class-Based',
            bg: 'var(--ds-cls-wash)',
            fg: 'var(--ds-cls-text)',
            bd: 'var(--ds-cls-border)',
          }
        : track === 'shared'
          ? {
              text: 'Shared Contract',
              bg: 'var(--ds-bun-wash)',
              fg: 'var(--ds-bun-text)',
              bd: 'var(--ds-bun-border)',
            }
          : null;

  return (
    <div
      className="not-prose my-5 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
      style={{ boxShadow: 'var(--ds-shadow-l2)' }}
    >
      {title || showFilter || trackBadge ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {title ? (
              <h3 className="font-mono text-xs font-semibold text-[var(--ds-fg)]">{title}</h3>
            ) : null}
            {trackBadge ? (
              <span
                className="rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold"
                style={{
                  backgroundColor: trackBadge.bg,
                  color: trackBadge.fg,
                  borderColor: trackBadge.bd,
                }}
              >
                {trackBadge.text}
              </span>
            ) : null}
          </div>

          {showFilter ? (
            <label className="relative flex items-center">
              <span className="sr-only">Filter API members</span>
              <Search
                className="pointer-events-none absolute left-2.5 size-3.5 text-[var(--ds-fg-subtle)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Filter ${rows.length} members`}
                className="ds-focus min-h-7 w-48 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] pl-8 pr-2.5 font-mono text-xs text-[var(--ds-fg)] placeholder:text-[var(--ds-fg-subtle)]"
              />
            </label>
          ) : null}
        </div>
      ) : null}

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full table-fixed border-collapse text-left text-xs">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <colgroup>
            <col className="w-[22%]" />
            <col className="w-[25%]" />
            <col className="w-[19%]" />
            <col className="w-[34%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)] font-mono text-[10.5px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              <th scope="col" className="px-4 py-2.5 font-semibold">
                Member
              </th>
              <th scope="col" className="px-4 py-2.5 font-semibold">
                Type
              </th>
              <th scope="col" className="px-4 py-2.5 font-semibold">
                Default
              </th>
              <th scope="col" className="px-4 py-2.5 font-semibold">
                Behavior
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--ds-line-subtle)]">
            {filtered.map((row) => (
              <tr
                key={row.name}
                id={row.anchor}
                className="align-top transition-colors hover:bg-[var(--ds-elevated)]"
              >
                <td className="min-w-0 overflow-hidden break-words px-4 py-3 font-mono text-xs font-semibold text-[var(--ds-fg)] [overflow-wrap:anywhere]">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {row.anchor ? (
                      <a
                        href={`#${row.anchor}`}
                        className="ds-focus inline-flex min-w-0 items-center gap-1 rounded text-[var(--ds-fg)] hover:text-[var(--ds-link)]"
                      >
                        <Hash className="size-3 shrink-0 text-[var(--ds-fg-subtle)]" aria-hidden="true" />
                        <span className="break-all">{row.name}</span>
                      </a>
                    ) : (
                      <span className="break-all">{row.name}</span>
                    )}
                    {row.required ? (
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase"
                        style={{
                          backgroundColor: 'var(--ds-err-wash)',
                          color: 'var(--ds-err-text)',
                        }}
                      >
                        req
                      </span>
                    ) : null}
                    {row.deprecated ? (
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase"
                        style={{
                          backgroundColor: 'var(--ds-warn-wash)',
                          color: 'var(--ds-warn-text)',
                        }}
                      >
                        deprecated
                      </span>
                    ) : null}
                  </div>
                </td>
                <td className="min-w-0 overflow-hidden break-words px-4 py-3 font-mono text-[11.5px] leading-relaxed text-[var(--ds-fn-text)] [overflow-wrap:anywhere]">
                  <code className="block max-w-full whitespace-normal break-words [overflow-wrap:anywhere]">
                    {row.type}
                  </code>
                </td>
                <td className="min-w-0 overflow-hidden break-words px-4 py-3 font-mono text-[11px] text-[var(--ds-fg-muted)] [overflow-wrap:anywhere]">
                  {row.defaultValue ? (
                    <code className="block w-fit max-w-full whitespace-normal break-all rounded bg-[color-mix(in_srgb,var(--ds-code)_82%,transparent)] px-1.5 py-0.5 text-[var(--ds-fg-secondary)] [overflow-wrap:anywhere]">
                      {row.defaultValue}
                    </code>
                  ) : (
                    <span className="text-[var(--ds-fg-subtle)]">none</span>
                  )}
                </td>
                <td className="min-w-0 overflow-hidden break-words px-4 py-3 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                  {row.behavior}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="divide-y divide-[var(--ds-line-subtle)] md:hidden">
        {filtered.map((row) => (
          <div key={`m-${row.name}`} data-anchor={row.anchor} className="space-y-1.5 px-3.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              {row.anchor ? (
                <a
                  href={`#${row.anchor}`}
                  className="ds-focus inline-flex items-center gap-1 rounded font-mono text-xs font-semibold text-[var(--ds-fg)] hover:text-[var(--ds-link)]"
                >
                  <Hash className="size-3 text-[var(--ds-fg-subtle)]" aria-hidden="true" />
                  <code>{row.name}</code>
                </a>
              ) : (
                <code className="font-mono text-xs font-semibold text-[var(--ds-fg)]">{row.name}</code>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                {row.required ? (
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase"
                    style={{ backgroundColor: 'var(--ds-err-wash)', color: 'var(--ds-err-text)' }}
                  >
                    req
                  </span>
                ) : null}
                {row.deprecated ? (
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase"
                    style={{ backgroundColor: 'var(--ds-warn-wash)', color: 'var(--ds-warn-text)' }}
                  >
                    deprecated
                  </span>
                ) : null}
                {row.defaultValue ? (
                  <code className="rounded bg-[var(--ds-code)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
                    default: {row.defaultValue}
                  </code>
                ) : null}
              </div>
            </div>
            <div className="font-mono text-[11px] break-words text-[var(--ds-fn-text)]">
              {row.type}
            </div>
            <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">{row.behavior}</p>
          </div>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="px-4 py-5 text-center text-xs text-[var(--ds-fg-muted)]">
          No API members matched &quot;{query}&quot;.
        </div>
      ) : null}
    </div>
  );
}
