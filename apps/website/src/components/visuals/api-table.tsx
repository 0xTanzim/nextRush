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

function renderMemberName(name: string) {
  const parenIdx = name.indexOf('(');
  if (parenIdx > 0 && name.endsWith(')')) {
    const fnName = name.slice(0, parenIdx);
    const params = name.slice(parenIdx);
    return (
      <>
        <span className="text-[var(--ds-syn-fn)]">{fnName}</span>
        <span className="font-normal text-[var(--ds-fg-muted)]">{params}</span>
      </>
    );
  }
  return <span className="text-[var(--ds-fg)]">{name}</span>;
}

function getDefaultToneClass(val: string) {
  const t = val.trim();
  if (/^\d/.test(t) || t === 'true' || t === 'false') {
    return 'text-[var(--ds-syn-num)]';
  }
  if (t.startsWith("'") || t.startsWith('"')) {
    return 'text-[var(--ds-syn-str)]';
  }
  return 'text-[var(--ds-fg-secondary)]';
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
  const hasAnyDefault = rows.some((row) => Boolean(row.defaultValue));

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
            {hasAnyDefault ? (
              <>
                <col className="w-[24%]" />
                <col className="w-[29%]" />
                <col className="w-[13%]" />
                <col className="w-[34%]" />
              </>
            ) : (
              <>
                <col className="w-[28%]" />
                <col className="w-[32%]" />
                <col className="w-[40%]" />
              </>
            )}
          </colgroup>
          <thead>
            <tr className="border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)] font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              <th scope="col" className="px-4 py-2 font-semibold">
                Member
              </th>
              <th scope="col" className="px-4 py-2 font-semibold">
                Type
              </th>
              {hasAnyDefault ? (
                <th scope="col" className="px-4 py-2 font-semibold">
                  Default
                </th>
              ) : null}
              <th scope="col" className="px-4 py-2 font-semibold">
                Behavior
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--ds-line-subtle)]">
            {filtered.map((row) => (
              <tr
                key={row.name}
                id={row.anchor}
                className="group align-top transition-colors hover:bg-[var(--ds-page)]"
              >
                <td className="min-w-0 overflow-hidden px-4 py-2.5 font-mono text-[12.5px] font-semibold [overflow-wrap:break-word]">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {row.anchor ? (
                      <a
                        href={`#${row.anchor}`}
                        className="ds-focus inline-flex min-w-0 items-center gap-1 rounded hover:text-[var(--ds-link)]"
                      >
                        <span className="break-words [overflow-wrap:anywhere]">
                          {renderMemberName(row.name)}
                        </span>
                        <Hash
                          className="size-3 shrink-0 text-[var(--ds-fg-subtle)] opacity-0 transition-opacity group-hover:opacity-100"
                          aria-hidden="true"
                        />
                      </a>
                    ) : (
                      <span className="break-words [overflow-wrap:anywhere]">
                        {renderMemberName(row.name)}
                      </span>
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
                <td className="min-w-0 overflow-hidden break-words px-4 py-2.5 font-mono text-[11.5px] leading-relaxed [overflow-wrap:anywhere]">
                  <code className="inline-block max-w-full whitespace-normal break-words text-[var(--ds-syn-type)] [overflow-wrap:anywhere]">
                    {row.type}
                  </code>
                </td>
                {hasAnyDefault ? (
                  <td className="min-w-0 overflow-hidden break-words px-4 py-2.5 font-mono text-[11.5px] text-[var(--ds-fg-muted)] [overflow-wrap:anywhere]">
                    {row.defaultValue ? (
                      <code
                        className={`inline-block w-fit max-w-full whitespace-normal break-words rounded border border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-1.5 py-0.5 font-medium [overflow-wrap:anywhere] ${getDefaultToneClass(row.defaultValue)}`}
                      >
                        {row.defaultValue}
                      </code>
                    ) : (
                      <span className="text-[var(--ds-fg-subtle)]">·</span>
                    )}
                  </td>
                ) : null}
                <td className="min-w-0 overflow-hidden break-words px-4 py-2.5 text-[12.5px] leading-relaxed text-[var(--ds-fg-secondary)]">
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
