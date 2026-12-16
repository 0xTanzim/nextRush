'use client';

import { CopyButton } from '@/components/copy-button';
import { FileCode, Play, RotateCcw, Terminal } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const codeExample = `import { createApp, createRouter, listen } from "nextrush";

const app = createApp();
const users = createRouter();
users.get("/", (ctx) =>
  ctx.json({ message: "Hello NextRush!" })
);
app.route("/users", users);
await listen(app, 8080);`;

const soft = {
  kw: 'text-[var(--code-keyword)]',
  fn: 'text-[var(--code-function)]',
  prop: 'text-[var(--code-property)]',
  str: 'text-[var(--code-string)]',
  num: 'text-[var(--code-number)]',
  var: 'text-[var(--code-variable)]',
  punc: 'text-[var(--code-punctuation)]',
} as const;

const codeLines: ReactNode[] = [
  <>
    <span className={soft.kw}>import</span>
    <span className={soft.var}> {'{ '}</span>
    <span className={soft.prop}>createApp</span>
    <span className={soft.var}>, </span>
    <span className={soft.prop}>createRouter</span>
    <span className={soft.var}>, </span>
    <span className={soft.prop}>listen</span>
    <span className={soft.var}> {'}'} </span>
    <span className={soft.kw}>from</span>
    <span className={soft.str}> &quot;nextrush&quot;</span>
    <span className={soft.punc}>;</span>
  </>,
  <>&nbsp;</>,
  <>
    <span className={soft.kw}>const</span>
    <span className={soft.var}> app = </span>
    <span className={soft.fn}>createApp</span>
    <span className={soft.punc}>();</span>
  </>,
  <>
    <span className={soft.kw}>const</span>
    <span className={soft.var}> users = </span>
    <span className={soft.fn}>createRouter</span>
    <span className={soft.punc}>();</span>
  </>,
  <>
    <span className={soft.var}>users.</span>
    <span className={soft.fn}>get</span>
    <span className={soft.punc}>(</span>
    <span className={soft.str}>&quot;/&quot;</span>
    <span className={soft.var}>, (ctx) {'=> '}</span>
  </>,
  <>
    <span className={soft.var}>{'  '}ctx.</span>
    <span className={soft.fn}>json</span>
    <span className={soft.punc}>({'{ '}</span>
    <span className={soft.prop}>message</span>
    <span className={soft.punc}>: </span>
    <span className={soft.str}>&quot;Hello NextRush!&quot;</span>
    <span className={soft.punc}> {'}'}</span>
    <span className={soft.punc}>)</span>
  </>,
  <>
    <span className={soft.punc}>);</span>
  </>,
  <>
    <span className={soft.var}>app.</span>
    <span className={soft.fn}>route</span>
    <span className={soft.punc}>(</span>
    <span className={soft.str}>&quot;/users&quot;</span>
    <span className={soft.var}>, users</span>
    <span className={soft.punc}>);</span>
  </>,
  <>
    <span className={soft.kw}>await</span>
    <span className={soft.var}> </span>
    <span className={soft.fn}>listen</span>
    <span className={soft.punc}>(</span>
    <span className={soft.var}>app</span>
    <span className={soft.punc}>, </span>
    <span className={soft.num}>8080</span>
    <span className={soft.punc}>);</span>
  </>,
];

const CURL_COMMAND = 'curl localhost:8080/users';

type RunPhase = 'idle' | 'typing' | 'waiting' | 'done';

export function HeroCodeExample() {
  const [phase, setPhase] = useState<RunPhase>('idle');
  const [typed, setTyped] = useState('');
  const frameRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const autoRan = useRef(false);

  const clearTimers = () => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  };

  const run = () => {
    clearTimers();
    setTyped('');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTyped(CURL_COMMAND);
      setPhase('done');
      return;
    }
    setPhase('typing');
    let i = 0;
    const typeStep = () => {
      i += 1;
      setTyped(CURL_COMMAND.slice(0, i));
      if (i < CURL_COMMAND.length) {
        timers.current.push(window.setTimeout(typeStep, 26));
      } else {
        setPhase('waiting');
        timers.current.push(window.setTimeout(() => setPhase('done'), 550));
      }
    };
    timers.current.push(window.setTimeout(typeStep, 180));
  };

  useEffect(() => {
    const el = frameRef.current;
    if (!el || autoRan.current) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !autoRan.current) {
          autoRan.current = true;
          run();
          io.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clearTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const running = phase === 'typing' || phase === 'waiting';
  const done = phase === 'done';

  return (
    <div ref={frameRef} className="w-full animate-fade-up motion-reduce:animate-none animate-delay-500">
      <div className="group relative overflow-hidden rounded-[12px] border border-[var(--code-border)] bg-[var(--code-bg)] shadow-home">
        <div className="flex items-center gap-3 border-b border-[var(--code-border)] px-4 py-3 sm:px-5">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--brand-500)_14%,transparent)] text-[var(--brand-500)]"
          >
            <Terminal className="size-[18px]" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[0.9375rem] font-semibold leading-tight text-fd-foreground">
              NextRush Playground
            </span>
            <span className="mt-0.5 block truncate text-[0.8125rem] leading-tight text-fd-muted-foreground">
              Create a simple API and see it in action.
            </span>
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 border-b border-[var(--code-border)] bg-[var(--code-bg-header)] px-3 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-2 text-left">
            <FileCode className="size-3.5 shrink-0 text-[var(--code-punctuation)]" aria-hidden="true" />
            <span className="truncate font-mono text-[0.8rem] leading-none text-[var(--code-punctuation)]">
              src/index.ts
            </span>
            <span className="hidden shrink-0 font-mono text-[0.8rem] leading-none text-fd-muted-foreground sm:inline" aria-hidden="true">
              TypeScript
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="inline-flex rounded-md focus-within:ring-2 focus-within:ring-fd-ring [&>button]:focus:outline-none">
              <CopyButton code={codeExample} label="Copy code example" />
            </span>
            <button
              type="button"
              onClick={() => {
                if (!running) run();
              }}
              aria-disabled={running || undefined}
              aria-label={done ? 'Run the example again' : 'Run the example'}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--brand-solid)] px-3 text-xs font-semibold text-white transition-colors motion-reduce:transition-none hover:bg-[var(--brand-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--code-bg-header)] aria-disabled:cursor-wait aria-disabled:opacity-60"
            >
              {done ? <RotateCcw className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
              {running ? 'Running…' : done ? 'Run again' : 'Run'}
            </button>
          </div>
        </div>

        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tabindex=0 keeps the scrollable region keyboard-operable (WCAG 2.1.1); removing it would strand overflow content for keyboard users */}
        <pre className="code-showcase__pre text-left font-mono" tabIndex={0}>
          <code>
            {codeLines.map((line, i) => (
              <span key={i} className="code-showcase__line">
                <span className="code-showcase__line-no" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="code-showcase__line-text">{line}</span>
              </span>
            ))}
          </code>
        </pre>

        <div className="border-t border-[var(--code-border)] bg-[var(--code-bg-header)] px-4 py-3 font-mono text-[0.8rem] leading-relaxed sm:px-5">
          <p
            aria-hidden="true"
            className={`flex items-center gap-2 transition-opacity duration-200 motion-reduce:transition-none ${phase === 'idle' ? 'opacity-0' : 'opacity-100'}`}
          >
            <span className="text-[var(--code-punctuation)]">$</span>
            <span className="text-[var(--code-variable)]">
              {typed}
              {running ? <span className="ml-0.5 inline-block h-4 w-[7px] translate-y-0.5 animate-pulse bg-[var(--brand-link)] motion-reduce:animate-none" /> : null}
            </span>
          </p>
          <div
            className={`mt-2 transition-[opacity,transform] duration-300 motion-reduce:transition-none motion-reduce:transform-none ${
              done ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-1 opacity-0'
            }`}
            aria-live="polite"
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <span className="font-sans text-[0.8125rem] font-semibold text-fd-foreground">Response</span>
              <span className="rounded bg-[color-mix(in_srgb,var(--status-success)_16%,var(--surface-card))] px-1.5 py-0.5 text-xs font-semibold text-[color-mix(in_srgb,var(--status-success-text)_88%,black)]">
                200 OK
              </span>
              <span className="ml-auto text-[var(--code-punctuation)]">GET /users</span>
            </div>
            <div className="mt-2 rounded-md bg-[color-mix(in_srgb,var(--status-success)_8%,transparent)] px-3 py-2">
              <span className="block text-[var(--code-punctuation)]">{'{'}</span>
              <span className="block pl-4">
                <span className={soft.str}>&quot;message&quot;</span>
                <span className={soft.punc}>: </span>
                <span className={soft.str}>&quot;Hello NextRush!&quot;</span>
              </span>
              <span className="block text-[var(--code-punctuation)]">{'}'}</span>
            </div>
          </div>
          <p className="mt-2.5 font-sans text-[0.6875rem] leading-none text-fd-muted-foreground">
            Simulated in your browser
          </p>
          <span className="sr-only" aria-live="polite">
            {done ? 'Server listening on port 8080. GET /users returned 200 OK.' : ''}
          </span>
        </div>
      </div>
    </div>
  );
}
