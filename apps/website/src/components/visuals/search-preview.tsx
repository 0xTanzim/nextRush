'use client';

import { ArrowUpRight, Command, Loader2, Search, SearchX } from 'lucide-react';
import { type KeyboardEvent, useId, useMemo, useState } from 'react';

type SearchScope = 'all' | 'fn' | 'cls' | 'ref' | 'err';
type PreviewMode = 'live' | 'empty-query' | 'no-results' | 'loading';

interface SearchEntry {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly excerpt: string;
  readonly scope: Exclude<SearchScope, 'all'>;
  readonly badge: string;
}

const SCOPES: readonly { readonly id: SearchScope; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'fn', label: 'ƒ Functional' },
  { id: 'cls', label: '@ Class-Based' },
  { id: 'ref', label: 'Reference' },
  { id: 'err', label: 'Error Codes' },
];

const ENTRIES: readonly SearchEntry[] = [
  {
    id: 'trie-routing',
    title: 'Segment Trie routing and parameter constraints',
    path: '/docs/core/routing',
    excerpt: 'Static segments take priority over :id<int> constraints and trailing * wildcards.',
    scope: 'fn',
    badge: 'ƒ Functional',
  },
  {
    id: 'guard-pipeline',
    title: '@UseGuards execution order and 403 detours',
    path: '/docs/class/guards',
    excerpt: 'Guards run before @UseInterceptors and route denials straight to @UseFilters.',
    scope: 'cls',
    badge: '@ Class-Based',
  },
  {
    id: 'di-scopes',
    title: 'Singleton, Request, and Transient DI lifetimes',
    path: '/docs/class/di',
    excerpt: 'Request-scoped providers allocate once per HTTP request and dispose at response end.',
    scope: 'cls',
    badge: '@ Class-Based',
  },
  {
    id: 'create-app-options',
    title: 'createApp(options) configuration contract',
    path: '/docs/reference/create-app',
    excerpt: 'Configure basePath, bodyLimit, trustProxy, and structured error serialization.',
    scope: 'ref',
    badge: 'Reference',
  },
  {
    id: 'err-not-found',
    title: 'NR_ROUTE_NOT_FOUND (HTTP 404)',
    path: '/docs/reference/errors#nr-route-not-found',
    excerpt: 'Emitted when no static segment, constraint gate, or wildcard matches the path.',
    scope: 'err',
    badge: 'Error Code',
  },
  {
    id: 'err-validation',
    title: 'NR_VALIDATION_FAILED (HTTP 422)',
    path: '/docs/reference/errors#nr-validation-failed',
    excerpt: 'Returns per-field issues inside nextrush.error.v1 before the route handler executes.',
    scope: 'err',
    badge: 'Error Code',
  },
];

function highlightMatch(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-[var(--ds-fn-wash)] px-0.5 text-[var(--ds-fn-text)]">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

function badgeStyle(scope: Exclude<SearchScope, 'all'>) {
  switch (scope) {
    case 'fn':
      return { bg: 'var(--ds-fn-wash)', fg: 'var(--ds-fn-text)' };
    case 'cls':
      return { bg: 'var(--ds-cls-wash)', fg: 'var(--ds-cls-text)' };
    case 'err':
      return { bg: 'var(--ds-err-wash)', fg: 'var(--ds-err-text)' };
    default:
      return { bg: 'var(--ds-bun-wash)', fg: 'var(--ds-bun-text)' };
  }
}

export function SearchPreview() {
  const [scope, setScope] = useState<SearchScope>('all');
  const [query, setQuery] = useState('route');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('live');
  const [activeIdx, setActiveIdx] = useState(0);
  const listboxId = useId();

  const effectiveQuery =
    previewMode === 'empty-query' ? '' : previewMode === 'no-results' ? 'graphql-federation' : query;

  const matches = useMemo(() => {
    if (previewMode === 'loading') return [];
    const q = effectiveQuery.trim().toLowerCase();
    return ENTRIES.filter((entry) => {
      if (scope !== 'all' && entry.scope !== scope) return false;
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.path.toLowerCase().includes(q) ||
        entry.excerpt.toLowerCase().includes(q)
      );
    });
  }, [scope, effectiveQuery, previewMode]);

  const visibleMatches = useMemo(() => matches.slice(0, 4), [matches]);
  const safeActive = visibleMatches.length > 0 ? Math.min(activeIdx, visibleMatches.length - 1) : -1;

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (visibleMatches.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIdx((prev) => (prev + 1) % visibleMatches.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIdx((prev) => (prev - 1 + visibleMatches.length) % visibleMatches.length);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setPreviewMode('live');
      setQuery('');
    }
  };

  return (
    <div className="not-prose overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2">
        <div className="flex items-center gap-2">
          <Command className="size-3.5 text-[var(--ds-fg-muted)]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[var(--ds-fg)]">
            Command palette search (Cmd+K)
          </span>
        </div>

        <fieldset className="m-0 flex flex-wrap items-center gap-1 border-0 p-0">
          <legend className="sr-only">Preview palette state</legend>
          {(
            [
              { id: 'live', label: 'Results' },
              { id: 'empty-query', label: 'Empty' },
              { id: 'no-results', label: 'No match' },
              { id: 'loading', label: 'Loading' },
            ] as const
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              aria-pressed={previewMode === mode.id}
              onClick={() => {
                setPreviewMode(mode.id);
                setActiveIdx(0);
              }}
              className="ds-focus min-h-6 cursor-pointer rounded-md border px-2 font-mono text-[10.5px] font-medium"
              style={{
                borderColor: previewMode === mode.id ? 'var(--ds-brand-solid)' : 'var(--ds-line)',
                backgroundColor:
                  previewMode === mode.id ? 'var(--ds-fn-wash)' : 'var(--ds-page)',
                color: previewMode === mode.id ? 'var(--ds-fn-text)' : 'var(--ds-fg-muted)',
              }}
            >
              {mode.label}
            </button>
          ))}
        </fieldset>
      </div>

      <div className="border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-3.5 py-2.5">
        <div className="flex items-center gap-2 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-3 py-1.5">
          <Search className="size-4 shrink-0 text-[var(--ds-fg-subtle)]" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search NextRush documentation"
            value={effectiveQuery}
            onChange={(e) => {
              setPreviewMode('live');
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search routes, guards, middleware, or NR_* codes..."
            className="ds-focus min-h-7 w-full bg-transparent font-mono text-xs text-[var(--ds-fg)] placeholder:text-[var(--ds-fg-subtle)]"
          />
          <kbd className="hidden rounded border border-[var(--ds-line)] bg-[var(--ds-code)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ds-fg-muted)] sm:inline-block">
            Cmd+K
          </kbd>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {SCOPES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={scope === item.id}
              onClick={() => {
                setScope(item.id);
                setActiveIdx(0);
              }}
              className="ds-focus min-h-7 cursor-pointer rounded-full border px-2.5 font-mono text-[11px] font-medium transition-colors"
              style={{
                borderColor: scope === item.id ? 'var(--ds-brand-solid)' : 'var(--ds-line)',
                backgroundColor: scope === item.id ? 'var(--ds-fn-wash)' : 'var(--ds-card)',
                color: scope === item.id ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <ul
        id={listboxId}
        aria-label="Search results"
        className="m-0 list-none divide-y divide-[var(--ds-line-subtle)] p-0"
      >
        {previewMode === 'loading' ? (
          <li className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-[var(--ds-fg-muted)]">
            <Loader2 className="size-4 animate-spin text-[var(--ds-fn-text)]" aria-hidden="true" />
            <span>Indexing Functional, Class-Based, and Reference pages...</span>
          </li>
        ) : visibleMatches.length === 0 ? (
          <li className="flex flex-col items-center justify-center gap-1.5 px-4 py-8 text-center">
            <SearchX className="size-5 text-[var(--ds-fg-subtle)]" aria-hidden="true" />
            <div className="text-xs font-semibold text-[var(--ds-fg)]">
              No docs matched &quot;{effectiveQuery}&quot;
            </div>
            <p className="text-xs text-[var(--ds-fg-muted)]">
              Try a route pattern, decorator name, or NR_ error code.
            </p>
          </li>
        ) : (
          visibleMatches.map((entry, idx) => {
            const active = idx === safeActive;
            const style = badgeStyle(entry.scope);
            return (
              <li key={entry.id} id={`${listboxId}-${entry.id}`}>
                <button
                  type="button"
                  aria-current={active ? 'true' : undefined}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onFocus={() => setActiveIdx(idx)}
                  onClick={() => setActiveIdx(idx)}
                  className="ds-focus flex w-full cursor-pointer items-start justify-between gap-3 px-4 py-2.5 text-left transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--ds-elevated)' : 'transparent',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--ds-fg)]">
                        {highlightMatch(entry.title, effectiveQuery)}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                        style={{ backgroundColor: style.bg, color: style.fg }}
                      >
                        {entry.badge}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--ds-fg-secondary)]">
                      {highlightMatch(entry.excerpt, effectiveQuery)}
                    </p>
                    <div className="mt-1 font-mono text-[10.5px] text-[var(--ds-fg-subtle)]">
                      {entry.path}
                    </div>
                  </div>
                  <ArrowUpRight
                    className="mt-0.5 size-3.5 shrink-0 text-[var(--ds-fg-subtle)]"
                    aria-hidden="true"
                  />
                </button>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
