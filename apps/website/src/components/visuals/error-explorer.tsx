'use client';

import { Check, ChevronDown, Copy, Link as LinkIcon, Search, X } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import catalogData from '../../../public/errors.json';

type CategoryFilter = 'all' | '4xx' | '5xx';

interface CatalogErrorEntry {
  readonly code: string;
  readonly status: number;
  readonly title: string;
  readonly category: '4xx' | '5xx';
  readonly fix: string;
  readonly docs: string;
  readonly examples: {
    readonly dev: Record<string, unknown>;
    readonly prod: Record<string, unknown>;
  };
}

const CATALOG_ERRORS = catalogData.errors as readonly CatalogErrorEntry[];
const JSON_LINE_TOKEN_RE =
  /("(?:\\.|[^"\\])*")(\s*:)?|(\b(?:true|false|null)\b)|(-?\b\d+(?:\.\d+)?\b)|([{}[\],:])/g;

function renderJsonLine(line: string, lineIndex: number): ReactNode[] {
  const parts: ReactNode[] = [];
  let cursor = 0;
  let tokenIndex = 0;
  JSON_LINE_TOKEN_RE.lastIndex = 0;

  let match = JSON_LINE_TOKEN_RE.exec(line);
  while (match !== null) {
    if (match.index > cursor) {
      parts.push(line.slice(cursor, match.index));
    }
    const [full, quoted, colon, keyword, numberToken, punct] = match;
    if (quoted && colon) {
      parts.push(
        <span key={`${lineIndex}-${tokenIndex++}`} style={{ color: 'var(--ds-term-key)' }}>
          {quoted}
        </span>,
      );
      parts.push(
        <span key={`${lineIndex}-${tokenIndex++}`} style={{ color: 'var(--ds-term-muted)' }}>
          {colon}
        </span>,
      );
    } else if (quoted) {
      parts.push(
        <span key={`${lineIndex}-${tokenIndex++}`} style={{ color: 'var(--ds-term-str)' }}>
          {quoted}
        </span>,
      );
    } else if (keyword) {
      parts.push(
        <span key={`${lineIndex}-${tokenIndex++}`} style={{ color: 'var(--ds-term-kw)' }}>
          {keyword}
        </span>,
      );
    } else if (numberToken) {
      parts.push(
        <span key={`${lineIndex}-${tokenIndex++}`} style={{ color: 'var(--ds-term-num)' }}>
          {numberToken}
        </span>,
      );
    } else if (punct) {
      parts.push(
        <span key={`${lineIndex}-${tokenIndex++}`} style={{ color: 'var(--ds-term-muted)' }}>
          {punct}
        </span>,
      );
    } else {
      parts.push(full);
    }
    cursor = match.index + full.length;
    match = JSON_LINE_TOKEN_RE.exec(line);
  }

  if (cursor < line.length) {
    parts.push(line.slice(cursor));
  }
  return parts;
}

function EnvelopePane({
  label,
  badge,
  tone,
  payload,
  copyKey,
  copiedKey,
  onCopy,
}: {
  readonly label: string;
  readonly badge: string;
  readonly tone: 'warn' | 'err' | 'ok';
  readonly payload: Record<string, unknown>;
  readonly copyKey: string;
  readonly copiedKey: string | null;
  readonly onCopy: (key: string, text: string) => void;
}) {
  const json = useMemo(() => JSON.stringify(payload, null, 2), [payload]);
  const lines = useMemo(() => json.split('\n'), [json]);
  const isCopied = copiedKey === copyKey;
  const badgeColor =
    tone === 'err'
      ? 'var(--ds-term-err)'
      : tone === 'ok'
        ? 'var(--ds-term-ok)'
        : 'var(--ds-term-warn)';

  return (
    <div
      className="flex min-w-0 flex-col overflow-hidden rounded-xl border"
      style={{
        borderColor: 'var(--ds-term-line)',
        backgroundColor: 'var(--ds-term-bg)',
        color: 'var(--ds-term-fg)',
      }}
    >
      <div
        className="flex items-center justify-between gap-2 border-b px-3 py-2"
        style={{
          borderColor: 'var(--ds-term-line)',
          backgroundColor: 'var(--ds-term-bar)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="text-[11px] font-semibold uppercase tracking-wide"
            style={{ color: 'var(--ds-term-fg)' }}
          >
            {label}
          </span>
          <span
            className="rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold"
            style={{
              borderColor: 'var(--ds-term-line)',
              backgroundColor: 'var(--ds-term-well)',
              color: badgeColor,
            }}
          >
            {badge}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onCopy(copyKey, json)}
          aria-label={`Copy ${label} JSON envelope`}
          className="ds-focus inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-1 font-mono text-[10px] font-medium transition-colors"
          style={{
            borderColor: 'var(--ds-term-line)',
            backgroundColor: 'var(--ds-term-well)',
            color: isCopied ? 'var(--ds-term-ok)' : 'var(--ds-term-muted)',
          }}
        >
          {isCopied ? (
            <>
              <Check className="size-3" aria-hidden="true" />
              Copied
            </>
          ) : (
            <>
              <Copy className="size-3" aria-hidden="true" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre
        className="m-0 overflow-x-auto p-3 font-mono text-[11.5px] leading-relaxed"
        style={{
          backgroundColor: 'var(--ds-term-well)',
          color: 'var(--ds-term-fg)',
        }}
      >
        <code>
          {lines.map((line, index) => (
            <span key={index} className="block whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              {renderJsonLine(line, index)}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

export function ErrorExplorer() {
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedCode, setExpandedCode] = useState<string | null>('VALIDATION_ERROR');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return CATALOG_ERRORS.filter((item) => {
      if (filter !== 'all' && item.category !== filter) return false;
      if (!normalized) return true;
      return (
        item.code.toLowerCase().includes(normalized) ||
        String(item.status).includes(normalized) ||
        item.title.toLowerCase().includes(normalized) ||
        item.fix.toLowerCase().includes(normalized)
      );
    });
  }, [filter, query]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      setCopiedKey(null);
    }
  };

  const resetFilters = () => {
    setFilter('all');
    setQuery('');
  };

  const filters: readonly { readonly id: CategoryFilter; readonly label: string; readonly count: number }[] = [
    { id: 'all', label: 'All', count: catalogData.count },
    { id: '4xx', label: '4xx', count: catalogData.counts.client4xx },
    { id: '5xx', label: '5xx', count: catalogData.counts.server5xx },
  ];

  return (
    <div className="not-prose my-6 space-y-4">
      <div
        className="ds-pastel-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
        style={{
          ['--ds-pastel-bg' as string]: 'var(--ds-card)',
          ['--ds-pastel-ring' as string]: 'var(--ds-line)',
        }}
      >
        <fieldset className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0">
          <legend className="sr-only">Filter errors by HTTP status class</legend>
          {filters.map((option) => {
            const active = filter === option.id;
            const activeBg =
              option.id === '5xx'
                ? 'var(--ds-err-wash)'
                : option.id === '4xx'
                  ? 'var(--ds-warn-wash)'
                  : 'var(--ds-fn-wash)';
            const activeBorder =
              option.id === '5xx'
                ? 'var(--ds-err-border)'
                : option.id === '4xx'
                  ? 'var(--ds-warn-border)'
                  : 'var(--ds-fn-border)';
            const activeText =
              option.id === '5xx'
                ? 'var(--ds-err-text)'
                : option.id === '4xx'
                  ? 'var(--ds-warn-text)'
                  : 'var(--ds-fn-text)';

            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(option.id)}
                className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors"
                style={{
                  borderColor: active ? activeBorder : 'var(--ds-line)',
                  backgroundColor: active ? activeBg : 'var(--ds-page)',
                  color: active ? activeText : 'var(--ds-fg-secondary)',
                }}
              >
                <span>{option.label}</span>
                <span
                  className="rounded px-1 py-0.5 font-mono text-[10px] leading-none"
                  style={{
                    backgroundColor: active ? 'var(--ds-card)' : 'var(--ds-code)',
                    color: active ? activeText : 'var(--ds-fg-muted)',
                  }}
                >
                  {option.count}
                </span>
              </button>
            );
          })}
        </fieldset>

        <div className="relative flex min-w-0 flex-1 items-center sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5"
            style={{ color: 'var(--ds-fg-subtle)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search code, status, or fix..."
            aria-label="Search error codes"
            className="ds-focus h-9 w-full rounded-lg border pl-8 pr-8 text-xs transition-colors"
            style={{
              borderColor: 'var(--ds-line)',
              backgroundColor: 'var(--ds-page)',
              color: 'var(--ds-fg)',
            }}
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="ds-focus absolute right-1.5 inline-flex size-6 cursor-pointer items-center justify-center rounded-md"
              style={{ color: 'var(--ds-fg-muted)' }}
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-1 text-xs" style={{ color: 'var(--ds-fg-muted)' }}>
        <span aria-live="polite">
          Showing <strong style={{ color: 'var(--ds-fg)' }}>{filtered.length}</strong> of {catalogData.count} error codes
        </span>
        <span className="font-mono text-[11px]" style={{ color: 'var(--ds-fg-subtle)' }}>
          {catalogData.errorEnvelopeSchema}
        </span>
      </div>

      {filtered.length === 0 ? (
        <div
          className="ds-pastel-card flex flex-col items-center justify-center gap-2.5 px-6 py-10 text-center"
          style={{
            ['--ds-pastel-bg' as string]: 'var(--ds-card)',
            ['--ds-pastel-ring' as string]: 'var(--ds-line)',
          }}
        >
          <p className="m-0 text-sm font-semibold" style={{ color: 'var(--ds-fg)' }}>
            No matching error codes
          </p>
          <p className="m-0 text-xs" style={{ color: 'var(--ds-fg-muted)' }}>
            Try another status number, code name, or clear the current filter.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="ds-focus mt-1 inline-flex min-h-8 cursor-pointer items-center rounded-lg border px-3 text-xs font-semibold"
            style={{
              borderColor: 'var(--ds-line-strong)',
              backgroundColor: 'var(--ds-page)',
              color: 'var(--ds-fg)',
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <ul className="m-0 list-none space-y-2 p-0">
          {filtered.map((entry) => {
            const isExpanded = expandedCode === entry.code;
            const isServer = entry.category === '5xx';
            const codeCopied = copiedKey === `code:${entry.code}`;
            const badgeBg = isServer ? 'var(--ds-err-wash)' : 'var(--ds-warn-wash)';
            const badgeBorder = isServer ? 'var(--ds-err-border)' : 'var(--ds-warn-border)';
            const badgeText = isServer ? 'var(--ds-err-text)' : 'var(--ds-warn-text)';
            const panelId = `error-panel-${entry.code}`;

            return (
              <li
                key={entry.code}
                id={entry.code}
                className="ds-pastel-card scroll-mt-24 overflow-hidden"
                style={{
                  ['--ds-pastel-bg' as string]: 'var(--ds-card)',
                  ['--ds-pastel-ring' as string]: isExpanded ? badgeBorder : 'var(--ds-line)',
                }}
              >
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={panelId}
                  onClick={() => setExpandedCode((current) => (current === entry.code ? null : entry.code))}
                  className="ds-focus flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors"
                  style={{
                    backgroundColor: isExpanded ? 'var(--ds-page)' : 'transparent',
                  }}
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span
                      className="inline-flex w-11 shrink-0 items-center justify-center rounded-md border px-1.5 py-0.5 font-mono text-xs font-bold"
                      style={{
                        borderColor: badgeBorder,
                        backgroundColor: badgeBg,
                        color: badgeText,
                      }}
                    >
                      {entry.status}
                    </span>
                    <span
                      className="font-mono text-xs font-bold sm:text-[13px]"
                      style={{ color: 'var(--ds-fg)' }}
                    >
                      {entry.code}
                    </span>
                    <span className="text-xs" style={{ color: 'var(--ds-fg-secondary)' }}>
                      {entry.title}
                    </span>
                  </span>
                  <ChevronDown
                    className={`size-4 shrink-0 transition-transform duration-150 ${isExpanded ? 'rotate-180' : ''}`}
                    style={{ color: 'var(--ds-fg-muted)' }}
                    aria-hidden="true"
                  />
                </button>

                {isExpanded ? (
                  <div
                    id={panelId}
                    className="space-y-3 border-t px-4 py-4"
                    style={{
                      borderColor: 'var(--ds-line-subtle)',
                      backgroundColor: 'var(--ds-card)',
                    }}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <p
                          className="m-0 text-[11px] font-semibold uppercase tracking-wide"
                          style={{ color: 'var(--ds-fg-subtle)' }}
                        >
                          Recommended fix
                        </p>
                        <p className="m-0 text-xs leading-relaxed" style={{ color: 'var(--ds-fg-secondary)' }}>
                          {entry.fix}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopy(`code:${entry.code}`, entry.code)}
                          className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md border px-2 font-mono text-[11px] font-medium"
                          style={{
                            borderColor: 'var(--ds-line)',
                            backgroundColor: 'var(--ds-page)',
                            color: codeCopied ? 'var(--ds-ok-text)' : 'var(--ds-fg-secondary)',
                          }}
                        >
                          {codeCopied ? (
                            <>
                              <Check className="size-3" aria-hidden="true" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="size-3" aria-hidden="true" />
                              Copy code
                            </>
                          )}
                        </button>
                        <a
                          href={`#${entry.code}`}
                          className="ds-focus inline-flex min-h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium no-underline"
                          style={{
                            borderColor: 'var(--ds-line)',
                            backgroundColor: 'var(--ds-page)',
                            color: 'var(--ds-fg-secondary)',
                          }}
                        >
                          Permalink
                          <LinkIcon className="size-3" aria-hidden="true" />
                        </a>
                      </div>
                    </div>

                    <div className="grid gap-3 lg:grid-cols-2">
                      <EnvelopePane
                        label="Development"
                        badge="with fix hint"
                        tone={isServer ? 'warn' : 'ok'}
                        payload={entry.examples.dev}
                        copyKey={`dev:${entry.code}`}
                        copiedKey={copiedKey}
                        onCopy={handleCopy}
                      />
                      <EnvelopePane
                        label="Production"
                        badge={isServer ? 'redacted' : 'safe 4xx'}
                        tone={isServer ? 'err' : 'ok'}
                        payload={entry.examples.prod}
                        copyKey={`prod:${entry.code}`}
                        copiedKey={copiedKey}
                        onCopy={handleCopy}
                      />
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
