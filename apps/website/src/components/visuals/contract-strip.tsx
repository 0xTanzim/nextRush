'use client';

import { useState } from 'react';

type TokenKey = 'param' | 'header' | 'status' | 'body';

const TOKENS: readonly {
  readonly id: TokenKey;
  readonly label: string;
  readonly tone: 'fn' | 'bun' | 'ok' | 'cls';
}[] = [
  { id: 'param', label: 'Path param :id<int>', tone: 'fn' },
  { id: 'header', label: 'Header X-Request-Id', tone: 'bun' },
  { id: 'status', label: 'HTTP 200 JSON', tone: 'ok' },
  { id: 'body', label: 'Typed payload', tone: 'cls' },
];

function tokenPalette(tone: 'fn' | 'bun' | 'ok' | 'cls') {
  switch (tone) {
    case 'fn':
      return { bg: 'var(--ds-fn-wash)', fg: 'var(--ds-fn-text)', bd: 'var(--ds-fn)' };
    case 'bun':
      return { bg: 'var(--ds-bun-wash)', fg: 'var(--ds-bun-text)', bd: 'var(--ds-bun)' };
    case 'ok':
      return { bg: 'var(--ds-ok-wash)', fg: 'var(--ds-ok-text)', bd: 'var(--ds-ok)' };
    default:
      return { bg: 'var(--ds-cls-wash)', fg: 'var(--ds-cls-text)', bd: 'var(--ds-cls)' };
  }
}

export function ContractStrip() {
  const [active, setActive] = useState<TokenKey>('param');

  const mark = (key: TokenKey, tone: 'fn' | 'bun' | 'ok' | 'cls', text: string) => {
    const isHit = active === key;
    const pal = tokenPalette(tone);
    return (
      <button
        type="button"
        onMouseEnter={() => setActive(key)}
        onFocus={() => setActive(key)}
        onClick={() => setActive(key)}
        className="ds-focus inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center rounded px-1 py-0.5 font-mono text-[11.5px] transition-colors"
        style={{
          backgroundColor: isHit ? pal.bg : 'transparent',
          color: isHit ? pal.fg : 'var(--ds-fg)',
          boxShadow: isHit ? `inset 0 0 0 1px ${pal.bd}` : 'none',
        }}
      >
        {text}
      </button>
    );
  };

  return (
    <div className="not-prose my-5 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
        <span className="text-xs font-semibold text-[var(--ds-fg)]">
          Wire request to handler to wire response contract
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {TOKENS.map((token) => {
            const pal = tokenPalette(token.tone);
            const selected = active === token.id;
            return (
              <button
                key={token.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setActive(token.id)}
                className="ds-focus min-h-6 cursor-pointer rounded-full border px-2 font-mono text-[10.5px] font-semibold transition-colors"
                style={{
                  borderColor: selected ? pal.bd : 'var(--ds-line)',
                  backgroundColor: selected ? pal.bg : 'var(--ds-page)',
                  color: selected ? pal.fg : 'var(--ds-fg-muted)',
                }}
              >
                {token.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid divide-y divide-[var(--ds-line-subtle)] lg:grid-cols-3 lg:divide-x lg:divide-y-0">
        <div className="min-w-0 bg-[var(--ds-code)] p-3.5">
          <div className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            1. Wire request
          </div>
          <div className="ds-thin-scroll overflow-x-auto font-mono text-[11.5px] leading-6 text-[var(--ds-fg-secondary)]">
            <div>
              GET /api/users/{mark('param', 'fn', '42')} HTTP/1.1
            </div>
            <div>Host: api.nextrush.dev</div>
            <div>
              {mark('header', 'bun', 'X-Request-Id: req_01J9')}
            </div>
            <div>Accept: application/json</div>
          </div>
        </div>

        <div className="min-w-0 bg-[var(--ds-code)] p-3.5">
          <div className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            2. NextRush handler
          </div>
          <div className="ds-thin-scroll overflow-x-auto font-mono text-[11.5px] leading-6 text-[var(--ds-fg-secondary)]">
            <div>
              app.get(&apos;/api/users/{mark('param', 'fn', ':id<int>')}&apos;, (ctx) =&gt; {'{'}
            </div>
            <div>
              {'  '}const reqId = {mark('header', 'bun', "ctx.get('x-request-id')")};
            </div>
            <div>
              {'  '}return {mark('status', 'ok', 'ctx.json')}({mark('body', 'cls', '{ id: Number(ctx.params.id), reqId }')}, {mark('status', 'ok', '200')});
            </div>
            <div>{'}'});</div>
          </div>
        </div>

        <div className="min-w-0 bg-[var(--ds-code)] p-3.5">
          <div className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            3. Wire response
          </div>
          <div className="ds-thin-scroll overflow-x-auto font-mono text-[11.5px] leading-6 text-[var(--ds-fg-secondary)]">
            <div>
              HTTP/1.1 {mark('status', 'ok', '200 OK')}
            </div>
            <div>Content-Type: application/json</div>
            <div>
              {mark('header', 'bun', 'X-Request-Id: req_01J9')}
            </div>
            <div>
              {mark('body', 'cls', '{"id":42,"reqId":"req_01J9"}')}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
