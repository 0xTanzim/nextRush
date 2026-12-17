'use client';

import { CopyButton } from '@/components/copy-button';
import { ChevronDown, FileCode, Play, RotateCcw, Terminal } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

interface PlaygroundExample {
  id: string;
  title: string;
  description: string;
  filename: string;
  source: string;
  request: { method: string; path: string };
  response: {
    status: number;
    statusText: string;
    headers?: string[];
    body: string[];
    tone: 'success' | 'danger';
  };
}

const examples: PlaygroundExample[] = [
  {
    id: 'hello-world',
    title: 'Hello World',
    description: 'Create your first HTTP endpoint.',
    filename: 'main.ts',
    source: `import { createApp, createRouter, listen } from "nextrush";

const app = createApp();
const users = createRouter();

users.get("/", (ctx) =>
  ctx.json({ message: "Hello NextRush!" })
);

app.route("/users", users);
await listen(app, 8080);`,
    request: { method: 'GET', path: '/users' },
    response: {
      status: 200,
      statusText: 'OK',
      tone: 'success',
      body: ['{', '  "message": "Hello NextRush!"', '}'],
    },
  },
  {
    id: 'routing',
    title: 'Routing',
    description: 'Create routes and compose routers.',
    filename: 'main.ts',
    source: `import { createApp, createRouter, listen } from "nextrush";

const app = createApp();
const users = createRouter();

users.get("/", (ctx) => ctx.json([{ id: 1, name: "Ada" }]));
users.get("/:id", (ctx) => ctx.json({ id: ctx.params.id }));

app.route("/users", users);
await listen(app, 8080);`,
    request: { method: 'GET', path: '/users/42' },
    response: {
      status: 200,
      statusText: 'OK',
      tone: 'success',
      body: ['{', '  "id": "42"', '}'],
    },
  },
  {
    id: 'middleware',
    title: 'Middleware',
    description: 'Understand middleware composition.',
    filename: 'main.ts',
    source: `import { createApp, createRouter, listen } from "nextrush";

const app = createApp();

app.use(async (ctx, next) => {
  ctx.set("x-powered-by", "NextRush");
  await next();
});

const users = createRouter();
users.get("/", (ctx) => ctx.json({ ok: true }));
app.route("/users", users);
await listen(app, 8080);`,
    request: { method: 'GET', path: '/users' },
    response: {
      status: 200,
      statusText: 'OK',
      tone: 'success',
      headers: ['x-powered-by: NextRush'],
      body: ['{', '  "ok": true', '}'],
    },
  },
  {
    id: 'request-lifecycle',
    title: 'Request Lifecycle',
    description: 'Explore the request processing flow.',
    filename: 'main.ts',
    source: `import { createApp, listen } from "nextrush";

const app = createApp();
const trace: string[] = [];

app.use(async (ctx, next) => {
  trace.push("before: logger");
  await next();
  trace.push("after: logger");
});

app.get("/trace", (ctx) => {
  trace.push("handler");
  ctx.json({ trace: [...trace] });
});

await listen(app, 8080);`,
    request: { method: 'GET', path: '/trace' },
    response: {
      status: 200,
      statusText: 'OK',
      tone: 'success',
      body: [
        '{',
        '  "trace": [',
        '    "before: logger",',
        '    "handler",',
        '    "after: logger"',
        '  ]',
        '}',
      ],
    },
  },
  {
    id: 'error-handling',
    title: 'Error Handling',
    description: 'Demonstrate predictable error responses.',
    filename: 'main.ts',
    source: `import { createApp, NotFoundError, listen } from "nextrush";

const app = createApp();

app.get("/users/:id", (ctx) => {
  throw new NotFoundError("User not found");
});

await listen(app, 8080);`,
    request: { method: 'GET', path: '/users/42' },
    response: {
      status: 404,
      statusText: 'Not Found',
      tone: 'danger',
      body: [
        '{',
        '  "schema": "nextrush.error.v1",',
        '  "error": "NotFoundError",',
        '  "message": "User not found",',
        '  "code": "NOT_FOUND",',
        '  "status": 404',
        '}',
      ],
    },
  },
];

const TOKEN_CLASS: Record<string, string> = {
  kw: 'text-[var(--code-keyword)]',
  fn: 'text-[var(--code-function)]',
  str: 'text-[var(--code-string)]',
  num: 'text-[var(--code-number)]',
  var: 'text-[var(--code-variable)]',
  punc: 'text-[var(--code-punctuation)]',
  comment: 'text-[var(--code-punctuation)]',
  plain: '',
};

const KEYWORDS = new Set([
  'import',
  'from',
  'const',
  'let',
  'await',
  'async',
  'new',
  'throw',
  'return',
  'export',
  'function',
]);

const TOKEN_RE =
  /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\/.*$|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b|[{}()[\];,.:=><+\-*/!?&|]+|\s+)/g;

function tokenize(line: string): { text: string; kind: string }[] {
  const out: { text: string; kind: string }[] = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(line)) !== null) {
    if (m.index > lastIndex) out.push({ text: line.slice(lastIndex, m.index), kind: 'plain' });
    const t = m[0];
    let kind = 'plain';
    if (/^\s+$/.test(t)) kind = 'plain';
    else if (t.startsWith('//')) kind = 'comment';
    else if (/^["'`]/.test(t)) kind = 'str';
    else if (/^\d/.test(t)) kind = 'num';
    else if (/^[A-Za-z_$]/.test(t)) {
      const rest = line.slice(m.index + t.length);
      if (KEYWORDS.has(t)) kind = 'kw';
      else if (/^\s*\(/.test(rest)) kind = 'fn';
      else kind = 'var';
    } else kind = 'punc';
    out.push({ text: t, kind });
    lastIndex = m.index + t.length;
  }
  if (lastIndex < line.length) out.push({ text: line.slice(lastIndex), kind: 'plain' });
  return out;
}

type RunPhase = 'idle' | 'typing' | 'waiting' | 'done';

interface RunState {
  phase: RunPhase;
  typed: string;
}

const INITIAL_RUN: RunState = { phase: 'idle', typed: '' };

export function HeroCodeExample() {
  const [selectedId, setSelectedId] = useState(examples[0].id);
  const [runs, setRuns] = useState<Record<string, RunState>>({});
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const frameRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const timers = useRef<number[]>([]);
  const autoRan = useRef(false);

  const example = examples.find((e) => e.id === selectedId) ?? examples[0];
  const state = runs[example.id] ?? INITIAL_RUN;
  const open = openMap[example.id] ?? true;
  const running = state.phase === 'typing' || state.phase === 'waiting';
  const done = state.phase === 'done';

  const lines = useMemo(
    () => example.source.split('\n').map((line) => tokenize(line)),
    [example.source],
  );

  const clearTimers = () => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  };

  const run = (id: string) => {
    const target = examples.find((e) => e.id === id) ?? examples[0];
    const command = `curl localhost:8080${target.request.path}`;
    clearTimers();
    setOpenMap((prev) => ({ ...prev, [id]: true }));
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setRuns((prev) => ({ ...prev, [id]: { phase: 'done', typed: command } }));
      return;
    }
    setRuns((prev) => ({ ...prev, [id]: { phase: 'typing', typed: '' } }));
    let i = 0;
    const typeStep = () => {
      i += 1;
      setRuns((prev) => ({ ...prev, [id]: { phase: 'typing', typed: command.slice(0, i) } }));
      if (i < command.length) {
        timers.current.push(window.setTimeout(typeStep, 26));
      } else {
        setRuns((prev) => ({ ...prev, [id]: { phase: 'waiting', typed: command } }));
        timers.current.push(
          window.setTimeout(
            () => setRuns((prev) => ({ ...prev, [id]: { phase: 'done', typed: command } })),
            550,
          ),
        );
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
          run(examples[0].id);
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

  useEffect(() => {
    if (!menuOpen) return;
    listRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);

  const selectExample = (index: number) => {
    const next = examples[index];
    clearTimers();
    setSelectedId(next.id);
    setMenuOpen(false);
    setActiveIndex(index);
    buttonRef.current?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActiveIndex((i) => (i + 1) % examples.length);
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActiveIndex((i) => (i - 1 + examples.length) % examples.length);
        break;
      case 'Home':
        event.preventDefault();
        setActiveIndex(0);
        break;
      case 'End':
        event.preventDefault();
        setActiveIndex(examples.length - 1);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        selectExample(activeIndex);
        break;
      case 'Escape':
        event.preventDefault();
        setMenuOpen(false);
        buttonRef.current?.focus();
        break;
      case 'Tab':
        setMenuOpen(false);
        break;
      default:
        break;
    }
  };

  const responseTone =
    example.response.tone === 'danger'
      ? 'bg-[color-mix(in_srgb,var(--status-danger)_16%,var(--surface-card))] text-[var(--status-danger-text)]'
      : 'bg-[color-mix(in_srgb,var(--status-success)_16%,var(--surface-card))] text-[var(--status-success-text)]';

  return (
    <div ref={frameRef} className="w-full animate-fade-up motion-reduce:animate-none animate-delay-500">
      <div className="group relative overflow-hidden rounded-[12px] border border-[var(--code-border)] bg-[var(--code-bg)] shadow-home">
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--code-border)] px-4 py-3 sm:px-5">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--brand-500)_14%,transparent)] text-[var(--brand-500)]"
          >
            <Terminal className="size-[18px]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.9375rem] font-semibold leading-tight text-fd-foreground">
              NextRush Playground
            </span>
            <span className="mt-0.5 block truncate text-[0.8125rem] leading-tight text-fd-muted-foreground">
              {example.description}
            </span>
          </span>
          <div ref={menuRef} className="relative shrink-0">
            <button
              ref={buttonRef}
              type="button"
              aria-haspopup="listbox"
              aria-expanded={menuOpen}
              aria-label={`Example: ${example.title}`}
              onClick={() => {
                setActiveIndex(examples.findIndex((e) => e.id === selectedId));
                setMenuOpen((o) => !o);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--code-border)] bg-[var(--code-bg-header)] px-2.5 text-xs font-semibold text-fd-foreground transition-colors hover:border-[var(--brand-500)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
            >
              <span className="max-w-[9.5rem] truncate">{example.title}</span>
              <ChevronDown className={`size-3.5 transition-transform ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {menuOpen ? (
              <ul
                ref={listRef}
                role="listbox"
                aria-label="Choose an example"
                tabIndex={-1}
                aria-activedescendant={`example-option-${examples[activeIndex].id}`}
                onKeyDown={onMenuKeyDown}
                className="absolute right-0 top-[calc(100%+6px)] z-20 w-[min(19rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-[var(--code-border)] bg-[var(--code-bg)] p-1 shadow-home focus:outline-none"
              >
                {examples.map((item, index) => (
                  <li
                    key={item.id}
                    id={`example-option-${item.id}`}
                    role="option"
                    aria-selected={item.id === selectedId}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectExample(index)}
                    className={`cursor-pointer rounded-lg px-3 py-2 ${
                      index === activeIndex
                        ? 'bg-[color-mix(in_srgb,var(--brand-500)_12%,transparent)]'
                        : ''
                    }`}
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="font-mono text-[0.7rem] text-fd-muted-foreground">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="text-[0.8125rem] font-semibold text-fd-foreground">{item.title}</span>
                    </span>
                    <span className="mt-0.5 block pl-[1.85rem] text-xs leading-snug text-fd-muted-foreground">
                      {item.description}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 border-b border-[var(--code-border)] bg-[var(--code-bg-header)] px-3 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-2 text-left">
            <span
              aria-hidden="true"
              className="inline-flex h-5 shrink-0 items-center rounded bg-[color-mix(in_srgb,var(--brand-500)_16%,transparent)] px-1.5 font-mono text-[0.65rem] font-bold leading-none text-[var(--brand-link)]"
            >
              TS
            </span>
            <FileCode className="size-3.5 shrink-0 text-[var(--code-punctuation)]" aria-hidden="true" />
            <span className="truncate font-mono text-[0.8rem] leading-none text-[var(--code-punctuation)]">
              {example.filename}
            </span>
            <span className="hidden shrink-0 font-mono text-[0.8rem] leading-none text-fd-muted-foreground sm:inline" aria-hidden="true">
              TypeScript
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="inline-flex rounded-md focus-within:ring-2 focus-within:ring-fd-ring [&>button]:focus:outline-none">
              <CopyButton code={example.source} label="Copy code example" />
            </span>
            <button
              type="button"
              onClick={() => {
                if (!running) run(example.id);
              }}
              aria-disabled={running || undefined}
              aria-label={done ? 'Run the example again' : 'Run the example'}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--brand-solid)] px-3 text-xs font-semibold text-white transition-colors motion-reduce:transition-none hover:bg-[var(--brand-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--code-bg-header)] aria-disabled:cursor-wait aria-disabled:opacity-60"
            >
              {done ? <RotateCcw className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
              {running ? 'Running…' : done ? 'Run again' : 'Run example'}
            </button>
          </div>
        </div>

        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tabindex=0 keeps the scrollable region keyboard-operable (WCAG 2.1.1); removing it would strand overflow content for keyboard users */}
        <pre className="code-showcase__pre text-left font-mono" tabIndex={0}>
          <code>
            {lines.map((tokens, i) => (
              <span key={i} className="code-showcase__line">
                <span className="code-showcase__line-no" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="code-showcase__line-text">
                  {tokens.map((tok, j) => (
                    <span key={j} className={TOKEN_CLASS[tok.kind] ?? ''}>
                      {tok.text}
                    </span>
                  ))}
                </span>
              </span>
            ))}
          </code>
        </pre>

        <div className="border-t border-[var(--code-border)] bg-[var(--code-bg-header)] px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={`response-body-${example.id}`}
              onClick={() => setOpenMap((prev) => ({ ...prev, [example.id]: !open }))}
              className="inline-flex items-center gap-1.5 rounded font-sans text-[0.8125rem] font-semibold text-fd-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
            >
              <ChevronDown className={`size-3.5 transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
              Response
            </button>
            {done ? (
              <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${responseTone}`}>
                {example.response.status} {example.response.statusText}
              </span>
            ) : null}
            <span className="ml-auto text-[var(--code-punctuation)]">
              {example.request.method} {example.request.path}
            </span>
            {done ? (
              <span className="inline-flex rounded-md focus-within:ring-2 focus-within:ring-fd-ring [&>button]:focus:outline-none">
                <CopyButton
                  code={example.response.body.join('\n')}
                  label="Copy response"
                />
              </span>
            ) : null}
          </div>
          <div
            id={`response-body-${example.id}`}
            hidden={!open}
            className="mt-2 font-mono text-[0.8rem] leading-relaxed"
          >
            <p
              aria-hidden="true"
              className={`flex items-center gap-2 transition-opacity duration-200 motion-reduce:transition-none ${
                state.phase === 'idle' ? 'opacity-60' : 'opacity-100'
              }`}
            >
              <span className="text-[var(--code-punctuation)]">$</span>
              <span className="text-[var(--code-variable)]">
                {state.phase === 'idle' ? 'Press Run example to execute' : state.typed}
                {running ? (
                  <span className="ml-0.5 inline-block h-4 w-[7px] translate-y-0.5 animate-pulse bg-[var(--brand-link)] motion-reduce:animate-none" />
                ) : null}
              </span>
            </p>
            <div
              className={`mt-2 transition-[opacity,transform] duration-300 motion-reduce:transition-none motion-reduce:transform-none ${
                done ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-1 opacity-0'
              }`}
            >
              {example.response.headers?.length ? (
                <div className="mb-2 space-y-0.5 text-[var(--code-punctuation)]">
                  {example.response.headers.map((header) => (
                    <span key={header} className="block">
                      {header}
                    </span>
                  ))}
                </div>
              ) : null}
              <div
                className={`rounded-md px-3 py-2 ${
                  example.response.tone === 'danger'
                    ? 'bg-[color-mix(in_srgb,var(--status-danger)_8%,transparent)]'
                    : 'bg-[color-mix(in_srgb,var(--status-success)_8%,transparent)]'
                }`}
              >
                {example.response.body.map((line, i) => (
                  <span key={i} className="block">
                    {tokenize(line).map((tok, j) => (
                      <span key={j} className={TOKEN_CLASS[tok.kind] ?? ''}>
                        {tok.text}
                      </span>
                    ))}
                  </span>
                ))}
              </div>
            </div>
            <p className="mt-2.5 font-sans text-[0.6875rem] leading-none text-fd-muted-foreground">
              Simulated in your browser
            </p>
          </div>
          <span className="sr-only" aria-live="polite">
            {done
              ? `${example.title}: ${example.request.method} ${example.request.path} returned ${example.response.status} ${example.response.statusText}.`
              : ''}
          </span>
        </div>
      </div>
    </div>
  );
}
