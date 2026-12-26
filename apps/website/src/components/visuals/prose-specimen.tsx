'use client';

import { useState } from 'react';

export function ProseSpecimen() {
  const [mode, setMode] = useState<'after' | 'before'>('after');

  return (
    <div className="not-prose overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[var(--ds-fg)]">
            Reading rhythm and copy redline (64ch measure)
          </span>
        </div>

        <fieldset className="m-0 inline-flex items-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
          <legend className="sr-only">Prose comparison mode</legend>
          <button
            type="button"
            aria-pressed={mode === 'after'}
            onClick={() => setMode('after')}
            className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-[11px] font-semibold"
            style={{
              backgroundColor: mode === 'after' ? 'var(--ds-ok-wash)' : 'transparent',
              color: mode === 'after' ? 'var(--ds-ok-text)' : 'var(--ds-fg-muted)',
            }}
          >
            After (v7.0 clean)
          </button>
          <button
            type="button"
            aria-pressed={mode === 'before'}
            onClick={() => setMode('before')}
            className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-[11px] font-semibold"
            style={{
              backgroundColor: mode === 'before' ? 'var(--ds-err-wash)' : 'transparent',
              color: mode === 'before' ? 'var(--ds-err-text)' : 'var(--ds-fg-muted)',
            }}
          >
            Before (AI slop)
          </button>
        </fieldset>
      </div>

      <div className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_240px]">
        <article className="max-w-[64ch] space-y-3 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
          {mode === 'after' ? (
            <>
              <h3 className="text-lg font-semibold tracking-tight text-[var(--ds-fg)]">
                Route matching priority
              </h3>
              <p>
                NextRush splits each incoming URL on{' '}
                <code className="ds-inline-code">/</code> and walks a compiled segment trie.
                Registration order does not change match priority: static segments beat typed
                parameters such as{' '}
                <code className="ds-inline-code-key">:id&lt;int&gt;</code>, and typed parameters
                beat trailing <code className="ds-inline-code">*</code> wildcards.
              </p>
              <p>
                When a parameter fails its constraint (for example{' '}
                <code className="ds-inline-code">/api/users/abc</code> against{' '}
                <code className="ds-inline-code-key">:id&lt;int&gt;</code>), the router stops
                before calling the handler and emits HTTP 404 with{' '}
                <code className="ds-inline-code">NR_ROUTE_NOT_FOUND</code>.
              </p>
            </>
          ) : (
            <>
              <h3 className="text-lg font-semibold tracking-tight text-[var(--ds-fg)]">
                Unlocking Blazing-Fast Intelligent Routing!
              </h3>
              <p>
                Imagine NextRush routing as a smart postal sorting hub. It seamlessly empowers
                developers to craft robust, enterprise-ready APIs with zero effort. Simply register
                your routes and let the powerful trie engine effortlessly handle everything under
                the hood.
              </p>
              <p>
                Effortless! Whether you are building a small prototype or a massive distributed
                platform, our revolutionary constraint system just works out of the box.
              </p>
            </>
          )}
        </article>

        <aside className="space-y-2 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3 text-xs">
          <div className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            {mode === 'after' ? 'Enforced rules' : 'Flagged defects'}
          </div>
          {mode === 'after' ? (
            <ul className="m-0 list-none space-y-1.5 p-0 text-[var(--ds-fg-secondary)]">
              <li>1. Sentence-case heading, literal subject.</li>
              <li>2. Measure locked at 64ch max-width.</li>
              <li>3. Two-tier inline code (neutral vs key symbol).</li>
              <li>4. Zero analogies, zero filler adjectives.</li>
            </ul>
          ) : (
            <ul className="m-0 list-none space-y-1.5 p-0 text-[var(--ds-err-text)]">
              <li>1. Title-case hype heading + exclamation.</li>
              <li>2. Forced metaphor (&quot;postal sorting hub&quot;).</li>
              <li>3. Forbidden words: simply, powerful, robust, just.</li>
              <li>4. Zero concrete behavior or error code.</li>
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
