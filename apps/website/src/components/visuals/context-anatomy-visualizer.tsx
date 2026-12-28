'use client';

import { ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { HighlightedLine } from './syntax-tokens';
import { type StageCodeLine, type TraceTelemetryField, VisualStage } from './visual-stage';

interface ContextPart {
  readonly id: string;
  readonly rawLabel: string;
  readonly rawValue: string;
  readonly ctxProp: string;
  readonly ctxValue: string;
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly telemetry: readonly TraceTelemetryField[];
  readonly codeLines: readonly number[];
}

const CONTEXT_PARTS: readonly ContextPart[] = [
  {
    id: 'params',
    rawLabel: 'Path param',
    rawValue: 'POST /api/orders/42',
    ctxProp: 'ctx.params.id',
    ctxValue: '"42"',
    title: 'Route parameters bind to ctx.params',
    caption: 'The Segment Trie extracts :id before your handler runs.',
    statusPill: 'PARAMS',
    telemetry: [
      { label: 'Property', value: 'ctx.params.id', tone: 'bun' },
      { label: 'Value', value: '"42"' },
      { label: 'Parsed', value: 'during match' },
      { label: 'Type', value: 'string' },
    ],
    codeLines: [2],
  },
  {
    id: 'query',
    rawLabel: 'Query string',
    rawValue: '?currency=USD&dryRun=true',
    ctxProp: 'ctx.query',
    ctxValue: '{ currency: "USD", dryRun: "true" }',
    title: 'Query strings parse lazily on ctx.query',
    caption: 'Skipped completely on routes that never read query fields.',
    statusPill: 'QUERY · LAZY',
    telemetry: [
      { label: 'Property', value: 'ctx.query', tone: 'bun' },
      { label: 'currency', value: '"USD"' },
      { label: 'dryRun', value: '"true"' },
      { label: 'Cost', value: 'lazy parse' },
    ],
    codeLines: [3],
  },
  {
    id: 'header',
    rawLabel: 'HTTP header',
    rawValue: 'x-request-id: req_88a1',
    ctxProp: "ctx.get('x-request-id')",
    ctxValue: '"req_88a1"',
    title: 'Read headers case-insensitively with ctx.get()',
    caption: 'ctx.headers is a plain record; always call ctx.get(name).',
    statusPill: 'HEADER',
    telemetry: [
      { label: 'Method', value: "ctx.get('x-request-id')", tone: 'bun' },
      { label: 'Value', value: '"req_88a1"' },
      { label: 'Case', value: 'normalized' },
      { label: 'Avoid', value: 'ctx.headers.get()', tone: 'err' },
    ],
    codeLines: [4],
  },
  {
    id: 'body',
    rawLabel: 'JSON body',
    rawValue: '{"sku":"PRO-1","qty":2}',
    ctxProp: 'await ctx.readBody()',
    ctxValue: '{ sku: "PRO-1", qty: 2 }',
    title: 'Bounded body reads enforce byte ceilings',
    caption: 'Oversized streams reject with 413 instead of exhausting RAM.',
    statusPill: 'BODY · BOUNDED',
    telemetry: [
      { label: 'Method', value: 'await ctx.readBody()', tone: 'bun' },
      { label: 'Payload', value: 'PRO-1 (qty: 2)' },
      { label: 'Guard', value: 'readStreamBounded' },
      { label: 'Overflow', value: '413 Payload Too Large' },
    ],
    codeLines: [5],
  },
  {
    id: 'response',
    rawLabel: 'Response helper',
    rawValue: 'HTTP 201 Created · JSON',
    ctxProp: 'ctx.json(data, 201)',
    ctxValue: 'Web Response (201)',
    title: 'Write a standard Web Response',
    caption: 'Sets Content-Type and serializes JSON across every runtime.',
    statusPill: '201 CREATED',
    telemetry: [
      { label: 'Helper', value: 'ctx.json(data, 201)', tone: 'ok' },
      { label: 'Status', value: '201 Created', tone: 'ok' },
      { label: 'Type', value: 'Web Response' },
      { label: 'Portable', value: 'all 5 runtimes', tone: 'bun' },
    ],
    codeLines: [6, 7, 8],
  },
] as const;

const CTX_CODE: readonly StageCodeLine[] = [
  { n: 1, text: 'const order = async (ctx) => {' },
  { n: 2, text: '  const id = ctx.params.id;' },
  { n: 3, text: '  const { currency } = ctx.query;' },
  { n: 4, text: "  const reqId = ctx.get('x-request-id');" },
  { n: 5, text: '  const body = await ctx.readBody();' },
  { n: 6, text: '  ctx.json(' },
  { n: 7, text: '    { id, currency, reqId, body }, 201' },
  { n: 8, text: '  );' },
  { n: 9, text: '};' },
  { n: 10, text: "api.post('/api/orders/:id', order);" },
] as const;

export function ContextAnatomyVisualizer() {
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const current = CONTEXT_PARTS[stepIdx] ?? CONTEXT_PARTS[0];

  useEffect(() => {
    if (!playing) return;
    if (stepIdx >= CONTEXT_PARTS.length - 1) {
      const stopId = window.setTimeout(() => setPlaying(false), 0);
      return () => window.clearTimeout(stopId);
    }
    const ms = Math.round(1050 / speed);
    const id = window.setTimeout(() => {
      setStepIdx((prev) => Math.min(CONTEXT_PARTS.length - 1, prev + 1));
    }, ms);
    return () => window.clearTimeout(id);
  }, [playing, speed, stepIdx]);

  return (
    <div className="ctx-anatomy-stage">
      <VisualStage
      ruleSummary="Context exposes route params, lazy query parsing, normalized header lookups via ctx.get(), bounded JSON reading, and Web Response builders."
      trackLabel="ƒ Functional · Context"
      trackTone="fn"
      stepIndex={stepIdx}
      totalSteps={CONTEXT_PARTS.length}
      stepTitle={current.title}
      stepCaption={current.caption}
      statusPill={current.statusPill}
      statusTone={stepIdx === CONTEXT_PARTS.length - 1 ? 'ok' : 'bun'}
      telemetry={current.telemetry}
      playing={playing}
      speed={speed}
      onPrev={() => {
        setPlaying(false);
        setStepIdx(Math.max(0, stepIdx - 1));
      }}
      onNext={() => {
        setPlaying(false);
        setStepIdx(Math.min(CONTEXT_PARTS.length - 1, stepIdx + 1));
      }}
      onTogglePlay={() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          setStepIdx((prev) => (prev + 1) % CONTEXT_PARTS.length);
          return;
        }
        if (playing) {
          setPlaying(false);
          return;
        }
        setStepIdx(0);
        setPlaying(true);
      }}
      onReset={() => {
        setPlaying(false);
        setStepIdx(0);
      }}
      onSelectStep={(idx) => {
        setPlaying(false);
        setStepIdx(idx);
      }}
      onSpeedChange={setSpeed}
      codeFile="src/routes/orders.ts"
      codeLines={CTX_CODE}
      activeCodeLines={current.codeLines}
      invariantText="Call ctx.get(name) for headers instead of ctx.headers.get(name). ctx.headers is a plain record."
      invariantActionLabel="Inspect ctx.get()"
      onInvariantAction={() => {
        setPlaying(false);
        setStepIdx(2);
      }}
      canvas={
        <div className="space-y-2.5">
          <div className="flex items-center justify-between font-mono text-[10.5px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            <span>HTTP input (click any row)</span>
            <span>Context property</span>
          </div>
          <div className="space-y-2">
            {CONTEXT_PARTS.map((part, idx) => {
              const active = idx === stepIdx;
              return (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx(idx);
                  }}
                  className="ds-focus grid w-full cursor-pointer gap-3 rounded-xl border p-3.5 text-left transition-all sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center"
                  style={{
                    borderColor: active ? 'var(--ds-fn)' : 'var(--ds-line)',
                    borderWidth: active ? '1.5px' : '1px',
                    backgroundColor: active ? 'var(--ds-fn-wash)' : 'var(--ds-card)',
                    boxShadow: active ? 'var(--ds-shadow-l2)' : 'none',
                  }}
                >
                  <div className="min-w-0">
                    <span
                      className="block font-mono text-[10px] font-semibold uppercase tracking-wider"
                      style={{ color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-subtle)' }}
                    >
                      {part.rawLabel}
                    </span>
                    <code className="mt-0.5 block whitespace-normal break-words font-mono text-xs font-semibold text-[var(--ds-fg)]">
                      {part.rawValue}
                    </code>
                  </div>
                  <span
                    className="hidden size-6 shrink-0 items-center justify-center rounded-full border sm:inline-flex"
                    style={{
                      borderColor: active ? 'var(--ds-fn-border)' : 'var(--ds-line)',
                      backgroundColor: active ? 'var(--ds-card)' : 'var(--ds-page)',
                      color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-subtle)',
                    }}
                    aria-hidden="true"
                  >
                    <ArrowRight className="size-3.5" />
                  </span>
                  <div
                    className="min-w-0 rounded-lg border px-3 py-2 font-mono text-[11px] leading-relaxed"
                    style={{
                      borderColor: active ? 'var(--ds-fn-border)' : 'var(--ds-line)',
                      backgroundColor: active ? 'var(--ds-card)' : 'var(--ds-code)',
                    }}
                  >
                    <span className="block font-semibold text-[var(--ds-bun-text)]">{part.ctxProp}</span>
                    <span className="block whitespace-normal break-words">
                      <HighlightedLine text={part.ctxValue} />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      }
      />
    </div>
  );
}
