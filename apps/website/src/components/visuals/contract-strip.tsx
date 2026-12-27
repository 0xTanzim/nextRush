'use client';

import { type ReactNode, useState } from 'react';
import { HighlightedBlock } from './syntax-tokens';

type TokenKey = 'param' | 'header' | 'status' | 'body';
type TokenTone = 'fn' | 'bun' | 'ok' | 'err' | 'cls';

export type ContractStripVariant = 'ok' | 'error';

const OK_TOKENS: readonly {
  readonly id: TokenKey;
  readonly label: string;
  readonly tone: TokenTone;
}[] = [
  { id: 'param', label: 'Path param :id<int>', tone: 'fn' },
  { id: 'header', label: 'Header X-Request-Id', tone: 'bun' },
  { id: 'status', label: 'HTTP 200 JSON', tone: 'ok' },
  { id: 'body', label: 'Typed payload', tone: 'cls' },
];

const ERROR_TOKENS: readonly {
  readonly id: TokenKey;
  readonly label: string;
  readonly tone: TokenTone;
}[] = [
  { id: 'param', label: 'Path param :id<int>', tone: 'fn' },
  { id: 'header', label: 'Header X-Request-Id', tone: 'bun' },
  { id: 'status', label: 'HTTP 404 NOT_FOUND', tone: 'err' },
  { id: 'body', label: 'nextrush.error.v1', tone: 'cls' },
];

function tokenPalette(tone: TokenTone) {
  switch (tone) {
    case 'fn':
      return { bg: 'var(--ds-fn-wash)', fg: 'var(--ds-fn-text)', bd: 'var(--ds-fn)' };
    case 'bun':
      return { bg: 'var(--ds-bun-wash)', fg: 'var(--ds-bun-text)', bd: 'var(--ds-bun)' };
    case 'ok':
      return { bg: 'var(--ds-ok-wash)', fg: 'var(--ds-ok-text)', bd: 'var(--ds-ok)' };
    case 'err':
      return { bg: 'var(--ds-err-wash)', fg: 'var(--ds-err-text)', bd: 'var(--ds-err)' };
    default:
      return { bg: 'var(--ds-cls-wash)', fg: 'var(--ds-cls-text)', bd: 'var(--ds-cls)' };
  }
}

export function ContractStrip({
  variant = 'ok',
}: {
  readonly variant?: ContractStripVariant;
}) {
  const [active, setActive] = useState<TokenKey>('param');
  const isError = variant === 'error';
  const tokens = isError ? ERROR_TOKENS : OK_TOKENS;

  const mark = (key: TokenKey, tone: TokenTone, content: ReactNode, edgeAlign = false) => {
    const isHit = active === key;
    const pal = tokenPalette(tone);
    return (
      <button
        type="button"
        onMouseEnter={() => setActive(key)}
        onFocus={() => setActive(key)}
        onClick={() => setActive(key)}
        className={`ds-focus inline-flex min-h-6 cursor-pointer items-center rounded px-1 py-0.5 text-left font-mono text-[11.5px] leading-5 transition-colors ${edgeAlign ? '-mx-1' : ''}`}
        style={{
          backgroundColor: isHit ? pal.bg : 'transparent',
          color: isHit ? pal.fg : undefined,
          boxShadow: isHit ? `inset 0 0 0 1px ${pal.bd}` : 'none',
        }}
      >
        {content}
      </button>
    );
  };

  return (
    <div
      className="not-prose my-5 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
      style={{ boxShadow: 'var(--ds-shadow-l2)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
        <span className="text-xs font-semibold text-[var(--ds-fg)]">
          {isError
            ? 'Wire request to NextRushError to nextrush.error.v1 envelope'
            : 'Wire request to handler to wire response contract'}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {tokens.map((token) => {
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
        <div className="min-w-0 bg-[var(--ds-card)] p-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              1. Wire request
            </span>
            <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-code-head)] px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
              HTTP
            </span>
          </div>
          <div className="ds-thin-scroll space-y-0.5 overflow-x-auto whitespace-pre font-mono text-[11.5px] leading-6">
            <div>
              <span className="font-semibold text-[var(--ds-syn-fn)]">GET</span>{' '}
              <span className="text-[var(--ds-fg)]">/api/users/</span>
              {mark(
                'param',
                'fn',
                <span className={active === 'param' ? '' : 'font-semibold text-[var(--ds-syn-num)]'}>
                  42
                </span>,
              )}{' '}
              <span className="text-[var(--ds-fg-subtle)]">HTTP/1.1</span>
            </div>
            <div>
              <span className="font-medium text-[var(--ds-syn-prop)]">Host</span>
              <span className="text-[var(--ds-syn-op)]">: </span>
              <span className="text-[var(--ds-syn-str)]">api.nextrush.dev</span>
            </div>
            <div>
              {mark(
                'header',
                'bun',
                <>
                  <span className={active === 'header' ? 'font-semibold' : 'font-medium text-[var(--ds-syn-prop)]'}>
                    X-Request-Id
                  </span>
                  <span className={active === 'header' ? '' : 'text-[var(--ds-syn-op)]'}>: </span>
                  <span className={active === 'header' ? '' : 'text-[var(--ds-syn-str)]'}>
                    req_01J9
                  </span>
                </>,
                true,
              )}
            </div>
            <div>
              <span className="font-medium text-[var(--ds-syn-prop)]">Accept</span>
              <span className="text-[var(--ds-syn-op)]">: </span>
              <span className="text-[var(--ds-syn-str)]">application/json</span>
            </div>
          </div>
        </div>

        <div className="min-w-0 bg-[var(--ds-card)] p-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              {isError ? '2. NextRush error' : '2. NextRush handler'}
            </span>
            <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-code-head)] px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
              TS
            </span>
          </div>
          <div className="ds-thin-scroll space-y-0.5 overflow-x-auto whitespace-pre font-mono text-[11.5px] leading-6 text-[var(--ds-fg)]">
            {isError ? (
              <>
                <div>
                  app.<span className="text-[var(--ds-syn-fn)]">get</span>(
                  <span className="text-[var(--ds-syn-str)]">&apos;/api/users/</span>
                  {mark(
                    'param',
                    'fn',
                    <span className={active === 'param' ? 'font-semibold' : 'text-[var(--ds-syn-str)]'}>
                      :id&lt;int&gt;
                    </span>,
                  )}
                  <span className="text-[var(--ds-syn-str)]">&apos;</span>, (ctx){' '}
                  <span className="text-[var(--ds-syn-op)]">=&gt;</span> {'{'}
                </div>
                <div>
                  {'  '}
                  <span className="text-[var(--ds-syn-kw)]">const</span> requestId{' '}
                  <span className="text-[var(--ds-syn-op)]">=</span>{' '}
                  {mark(
                    'header',
                    'bun',
                    <>
                      <span className={active === 'header' ? '' : 'text-[var(--ds-syn-fn)]'}>
                        ctx.get
                      </span>
                      (
                      <span className={active === 'header' ? '' : 'text-[var(--ds-syn-str)]'}>
                        &apos;x-request-id&apos;
                      </span>
                      )
                    </>,
                  )}
                  ;
                </div>
                <div>
                  {'  '}
                  <span className="text-[var(--ds-syn-kw)]">throw new</span>{' '}
                  {mark(
                    'body',
                    'cls',
                    <span className={active === 'body' ? 'font-semibold' : 'text-[var(--ds-syn-type)]'}>
                      NextRushError
                    </span>,
                  )}
                  (<span className="text-[var(--ds-syn-str)]">&apos;User not found&apos;</span>, {'{'}
                </div>
                <div>
                  {'    '}
                  {mark(
                    'status',
                    'err',
                    <>
                      status:{' '}
                      <span className={active === 'status' ? '' : 'text-[var(--ds-syn-num)]'}>
                        404
                      </span>
                      , code:{' '}
                      <span className={active === 'status' ? '' : 'text-[var(--ds-syn-str)]'}>
                        &apos;NOT_FOUND&apos;
                      </span>
                    </>,
                  )}
                  , requestId
                </div>
                <div>{'  }'});</div>
                <div>{'}'});</div>
              </>
            ) : (
              <>
                <div>
                  app.<span className="text-[var(--ds-syn-fn)]">get</span>(
                  <span className="text-[var(--ds-syn-str)]">&apos;/api/users/</span>
                  {mark(
                    'param',
                    'fn',
                    <span className={active === 'param' ? 'font-semibold' : 'text-[var(--ds-syn-str)]'}>
                      :id&lt;int&gt;
                    </span>,
                  )}
                  <span className="text-[var(--ds-syn-str)]">&apos;</span>, (ctx){' '}
                  <span className="text-[var(--ds-syn-op)]">=&gt;</span> {'{'}
                </div>
                <div>
                  {'  '}
                  <span className="text-[var(--ds-syn-kw)]">const</span> reqId{' '}
                  <span className="text-[var(--ds-syn-op)]">=</span>{' '}
                  {mark(
                    'header',
                    'bun',
                    <>
                      <span className={active === 'header' ? '' : 'text-[var(--ds-syn-fn)]'}>
                        ctx.get
                      </span>
                      (
                      <span className={active === 'header' ? '' : 'text-[var(--ds-syn-str)]'}>
                        &apos;x-request-id&apos;
                      </span>
                      )
                    </>,
                  )}
                  ;
                </div>
                <div>
                  {'  '}
                  <span className="text-[var(--ds-syn-kw)]">const</span> id{' '}
                  <span className="text-[var(--ds-syn-op)]">=</span>{' '}
                  <span className="text-[var(--ds-syn-type)]">Number</span>(ctx.params.id);
                </div>
                <div>
                  {'  '}
                  {mark(
                    'status',
                    'ok',
                    <span className={active === 'status' ? 'font-semibold' : 'text-[var(--ds-syn-fn)]'}>
                      ctx.json
                    </span>,
                  )}
                  (
                  {mark(
                    'body',
                    'cls',
                    <span className={active === 'body' ? 'font-semibold' : 'text-[var(--ds-fg)]'}>
                      {'{ id, reqId }'}
                    </span>,
                  )}
                  ,{' '}
                  {mark(
                    'status',
                    'ok',
                    <span className={active === 'status' ? 'font-semibold' : 'text-[var(--ds-syn-num)]'}>
                      200
                    </span>,
                  )}
                  );
                </div>
                <div>{'}'});</div>
              </>
            )}
          </div>
        </div>

        <div className="min-w-0 bg-[var(--ds-card)] p-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              3. Wire response
            </span>
            <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-code-head)] px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
              JSON
            </span>
          </div>
          <div className="ds-thin-scroll space-y-0.5 overflow-x-auto whitespace-pre font-mono text-[11.5px] leading-6">
            {isError ? (
              <>
                <div>
                  <span className="text-[var(--ds-fg-subtle)]">HTTP/1.1</span>{' '}
                  {mark(
                    'status',
                    'err',
                    <span className={active === 'status' ? 'font-semibold' : 'font-semibold text-[var(--ds-err-text)]'}>
                      404 Not Found
                    </span>,
                  )}
                </div>
                <div>
                  <span className="font-medium text-[var(--ds-syn-prop)]">Content-Type</span>
                  <span className="text-[var(--ds-syn-op)]">: </span>
                  <span className="text-[var(--ds-syn-str)]">application/json</span>
                </div>
                <div>
                  {mark(
                    'header',
                    'bun',
                    <>
                      <span className={active === 'header' ? 'font-semibold' : 'font-medium text-[var(--ds-syn-prop)]'}>
                        X-Request-Id
                      </span>
                      <span className={active === 'header' ? '' : 'text-[var(--ds-syn-op)]'}>: </span>
                      <span className={active === 'header' ? '' : 'text-[var(--ds-syn-str)]'}>
                        req_01J9
                      </span>
                    </>,
                    true,
                  )}
                </div>
                <div>
                  {mark(
                    'body',
                    'cls',
                    active === 'body' ? (
                      <span className="font-medium">
                        {`{"schema":"nextrush.error.v1","code":"NOT_FOUND","status":404}`}
                      </span>
                    ) : (
                      <HighlightedBlock
                        code={`{"schema":"nextrush.error.v1","code":"NOT_FOUND","status":404}`}
                        mode="json"
                      />
                    ),
                    true,
                  )}
                </div>
              </>
            ) : (
              <>
                <div>
                  <span className="text-[var(--ds-fg-subtle)]">HTTP/1.1</span>{' '}
                  {mark(
                    'status',
                    'ok',
                    <span className={active === 'status' ? 'font-semibold' : 'font-semibold text-[var(--ds-ok-text)]'}>
                      200 OK
                    </span>,
                  )}
                </div>
                <div>
                  <span className="font-medium text-[var(--ds-syn-prop)]">Content-Type</span>
                  <span className="text-[var(--ds-syn-op)]">: </span>
                  <span className="text-[var(--ds-syn-str)]">application/json</span>
                </div>
                <div>
                  {mark(
                    'header',
                    'bun',
                    <>
                      <span className={active === 'header' ? 'font-semibold' : 'font-medium text-[var(--ds-syn-prop)]'}>
                        X-Request-Id
                      </span>
                      <span className={active === 'header' ? '' : 'text-[var(--ds-syn-op)]'}>: </span>
                      <span className={active === 'header' ? '' : 'text-[var(--ds-syn-str)]'}>
                        req_01J9
                      </span>
                    </>,
                    true,
                  )}
                </div>
                <div>
                  {mark(
                    'body',
                    'cls',
                    active === 'body' ? (
                      <span className="font-medium">{`{"id":42,"reqId":"req_01J9"}`}</span>
                    ) : (
                      <HighlightedBlock code={`{"id":42,"reqId":"req_01J9"}`} mode="json" />
                    ),
                    true,
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
