'use client';

import { CopyButton } from '@/components/copy-button';
import { encodeShareHash } from '@/lib/sandbox/share';
import type { SandboxHttpMethod } from '@/lib/sandbox/contracts';
import { ArrowUpRight, ChevronDown, FileCode, Play, RotateCcw, Terminal } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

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
    source: `import { createApp, createRouter } from "nextrush";
import { listen } from "nextrush/serve";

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
    source: `import { createApp, createRouter } from "nextrush";
import { listen } from "nextrush/serve";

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
    source: `import { createApp, createRouter } from "nextrush";
import { listen } from "nextrush/serve";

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
    description: 'Explore per-request middleware flow.',
    filename: 'main.ts',
    source: `import { createApp } from "nextrush";
import { listen } from "nextrush/serve";

const app = createApp();

app.use(async (ctx, next) => {
  const start = performance.now();
  ctx.state.trace = ["before: logger"];
  await next();
  const ms = (performance.now() - start).toFixed(2);
  console.log(\`\${ctx.method} \${ctx.path} \${ctx.status} (\${ms}ms)\`);
});

app.get("/trace", (ctx) => {
  const trace = [...(ctx.state.trace as string[]), "handler"];
  ctx.json({ trace });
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
        '    "handler"',
        '  ]',
        '}',
      ],
    },
  },
  {
    id: 'class-di',
    title: 'Class & DI',
    description: 'Zero-reflect-metadata modules and controllers.',
    filename: 'app.ts',
    source: `import { createApp } from "nextrush";
import {
  Controller, Get, Module,
  Param, Service, registerModule,
} from "nextrush/class";
import { listen } from "nextrush/serve";

@Service()
class UserService {
  findById(id: string) {
    return { id, name: "Alice" };
  }
}

@Controller("/users")
class UserController {
  static readonly inject = [UserService] as const;
  constructor(private readonly users: UserService) {}

  @Get("/:id")
  findOne(@Param("id") id: string) {
    return this.users.findById(id);
  }
}

@Module({
  controllers: [UserController],
  providers: [UserService],
})
class AppModule {}

const app = createApp();
registerModule(app, AppModule, { prefix: "/api" });
await listen(app, 8080);`,
    request: { method: 'GET', path: '/api/users/42' },
    response: {
      status: 200,
      statusText: 'OK',
      tone: 'success',
      body: ['{', '  "id": "42",', '  "name": "Alice"', '}'],
    },
  },
  {
    id: 'portable-fetch',
    title: 'Portable Fetch',
    description: 'Run on Workers, Deno, Edge, or Next.js.',
    filename: 'worker.ts',
    source: `import { createApp } from "nextrush";
import { toFetchHandler } from "nextrush/fetch";

const app = createApp();

app.get("/health", (ctx) => ctx.json({ ok: true }));

export default {
  fetch: toFetchHandler(app),
};`,
    request: { method: 'GET', path: '/health' },
    response: {
      status: 200,
      statusText: 'OK',
      tone: 'success',
      body: ['{', '  "ok": true', '}'],
    },
  },
  {
    id: 'error-handling',
    title: 'Error Handling',
    description: 'Demonstrate predictable error responses.',
    filename: 'main.ts',
    source: `import { createApp, NotFoundError } from "nextrush";
import { listen } from "nextrush/serve";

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
  const router = useRouter();
  const [selectedId, setSelectedId] = useState(examples[0].id);
  const [runs, setRuns] = useState<Record<string, RunState>>({});
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuPlacement, setMenuPlacement] = useState<{
    left: number;
    width: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  }>({ left: 0, width: 304, top: 0, maxHeight: 380 });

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

  const computeMenuPlacement = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(Math.max(rect.width, 240), vw - 16);
    const left = Math.min(Math.max(rect.right - width, 8), vw - width - 8);
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const above = spaceBelow < 360 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(140, Math.min(380, above ? spaceAbove : spaceBelow));
    return above
      ? { left, width, bottom: vh - rect.top + 6, maxHeight }
      : { left, width, top: rect.bottom + 6, maxHeight };
  };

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
    let cancelled = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !autoRan.current && !cancelled) {
          autoRan.current = true;
          run(examples[0].id);
          io.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
      clearTimers();
      autoRan.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    listRef.current?.focus({ preventScroll: true });
    const list = listRef.current;
    const option = document.getElementById(`example-option-${examples[activeIndex].id}`);
    if (list && option) {
      const listRect = list.getBoundingClientRect();
      const optionRect = option.getBoundingClientRect();
      if (optionRect.bottom > listRect.bottom) list.scrollTop += optionRect.bottom - listRect.bottom;
      else if (optionRect.top < listRect.top) list.scrollTop -= listRect.top - optionRect.top;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        !(listRef.current && listRef.current.contains(target))
      ) {
        setMenuOpen(false);
      }
    };
    const reposition = () => {
      const placement = computeMenuPlacement();
      if (placement) setMenuPlacement(placement);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuOpen, activeIndex]);

  const selectExample = (index: number) => {
    const next = examples[index];
    clearTimers();
    setRuns((prev) => {
      const current = prev[selectedId];
      if (!current || (current.phase !== 'typing' && current.phase !== 'waiting')) return prev;
      return { ...prev, [selectedId]: INITIAL_RUN };
    });
    setSelectedId(next.id);
    setMenuOpen(false);
    setActiveIndex(index);
    buttonRef.current?.focus();
    if (runs[next.id]?.phase !== 'done') {
      run(next.id);
    }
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
      case 'Tab': {
        event.preventDefault();
        setMenuOpen(false);
        if (event.shiftKey) {
          buttonRef.current?.focus();
        } else {
          const copyButton = frameRef.current?.querySelector<HTMLButtonElement>(
            'button[aria-label="Copy code example"]',
          );
          (copyButton ?? buttonRef.current)?.focus();
        }
        break;
      }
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
      <div role="group" aria-labelledby="playground-title" className="group relative overflow-hidden rounded-[12px] border border-[var(--code-border)] bg-[var(--code-bg)] shadow-home">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--code-border)] px-4 py-3 sm:gap-3 sm:px-5">
          <span
            aria-hidden="true"
            className="flex size-[36px] shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--brand-500)_14%,transparent)] text-[var(--brand-500)]"
          >
            <Terminal className="size-[18px]" />
          </span>
          <span className="min-w-[140px] flex-1">
            <span id="playground-title" className="block break-words text-[0.9375rem] font-semibold leading-tight text-fd-foreground">
              NextRush Playground
            </span>
            <span className="mt-0.5 block text-[0.8125rem] leading-tight text-fd-muted-foreground">
              {example.description}
            </span>
          </span>
          <div ref={menuRef} className="relative w-full shrink-0 sm:w-auto">
            <button
              ref={buttonRef}
              type="button"
              aria-haspopup="listbox"
              aria-expanded={menuOpen}
              aria-label={`Example: ${example.title}`}
              onClick={() => {
                const opening = !menuOpen;
                if (opening) {
                  const placement = computeMenuPlacement();
                  if (placement) setMenuPlacement(placement);
                }
                setActiveIndex(examples.findIndex((e) => e.id === selectedId));
                setMenuOpen(opening);
              }}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--code-border)] bg-[var(--code-bg-header)] px-2.5 py-1 text-xs font-semibold text-fd-foreground transition-colors hover:border-[var(--brand-500)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring max-sm:w-full max-sm:justify-between"
            >
              <span className="min-w-0 flex-1 break-words text-left">{example.title}</span>
              <ChevronDown
                className={`size-3.5 transition-transform motion-reduce:transition-none ${menuOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
            {menuOpen && typeof document !== 'undefined'
              ? createPortal(
                  <ul
                    ref={listRef}
                    role="listbox"
                    aria-label="Choose an example"
                    tabIndex={0}
                    aria-activedescendant={`example-option-${examples[activeIndex].id}`}
                    onKeyDown={onMenuKeyDown}
                    style={{
                      position: 'fixed',
                      left: menuPlacement.left,
                      width: menuPlacement.width,
                      maxHeight: menuPlacement.maxHeight,
                      ...(menuPlacement.top !== undefined
                        ? { top: menuPlacement.top }
                        : { bottom: menuPlacement.bottom }),
                    }}
                    className="z-50 overflow-y-auto rounded-xl border border-[var(--code-border)] bg-[var(--code-bg)] p-1 shadow-home focus:outline-none"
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
                  </ul>,
                  document.body,
                )
              : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--code-border)] bg-[var(--code-bg-header)] px-3 py-2 sm:gap-3 sm:px-4">
          <div className="flex flex-1 items-center gap-2 text-left">
            <span
              aria-hidden="true"
              className="inline-flex h-5 shrink-0 items-center rounded bg-[color-mix(in_srgb,var(--brand-500)_16%,transparent)] px-1.5 font-mono text-[0.65rem] font-bold leading-none text-[var(--brand-link)]"
            >
              TS
            </span>
            <FileCode className="size-3.5 shrink-0 text-[var(--code-punctuation)]" aria-hidden="true" />
            <span className="shrink-0 whitespace-nowrap font-mono text-[0.8rem] leading-none text-[var(--code-punctuation)]">
              {example.filename}
            </span>
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
            <span className="inline-flex rounded-md has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-fd-ring [&>button]:focus:outline-none">
              <CopyButton code={example.source} label="Copy code example" />
            </span>
            <button
              type="button"
              onClick={() => {
                if (!running) run(example.id);
              }}
              aria-disabled={running || undefined}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md bg-[var(--brand-solid)] px-3 text-xs font-semibold text-[var(--on-brand)] transition-colors motion-reduce:transition-none hover:bg-[var(--brand-solid-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--code-bg-header)] aria-disabled:cursor-wait aria-disabled:opacity-60"
            >
              {done ? <RotateCcw className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
              {running ? 'Running…' : done ? 'Run again' : 'Run example'}
            </button>
          </div>
        </div>

        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tabindex=0 keeps the scrollable region keyboard-operable (WCAG 2.1.1); removing it would strand overflow content for keyboard users */}
        <pre
          role="group"
          className="code-showcase__pre playground-code text-left font-mono"
          tabIndex={0}
          aria-label={`${example.title} code example`}
        >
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
              className="inline-flex items-center gap-1.5 rounded py-1 font-sans text-[0.8125rem] font-semibold text-fd-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
            >
              <ChevronDown
                className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`}
                aria-hidden="true"
              />
              Response
            </button>
            {done ? (
              <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${responseTone}`}>
                {example.response.status} {example.response.statusText}
              </span>
            ) : null}
            <span className="ml-auto flex items-center gap-2 text-[var(--code-punctuation)]">
              <span>
                {example.request.method} {example.request.path}
              </span>
              {done ? (
                <span className="inline-flex rounded-md has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-fd-ring [&>button]:focus:outline-none">
                  <CopyButton
                    code={[
                      ...(example.response.headers ?? []),
                      ...(example.response.headers?.length ? [''] : []),
                      ...example.response.body,
                    ].join('\n')}
                    label="Copy response"
                  />
                </span>
              ) : null}
            </span>
          </div>
          <div
            id={`response-body-${example.id}`}
            hidden={!open}
            className="mt-2 font-mono text-[0.8rem] leading-relaxed"
          >
            <p
              aria-hidden="true"
              className={`flex items-start gap-2 transition-opacity duration-200 motion-reduce:transition-none ${
                state.phase === 'idle' ? 'opacity-60' : 'opacity-100'
              }`}
            >
              <span className="text-[var(--code-punctuation)]">$</span>
              <span className="min-w-0 break-words text-[var(--code-variable)]">
                {state.phase === 'idle' ? 'Press Run example to execute' : state.typed}
                {running ? (
                  <span className="ml-0.5 inline-block h-4 w-[7px] translate-y-0.5 animate-pulse bg-[var(--brand-link)] motion-reduce:animate-none" />
                ) : null}
              </span>
            </p>
            <div className="mt-2 min-h-[6.5rem]">
              {done ? (
                <>
                  {example.response.headers?.length ? (
                    <div className="mb-2 space-y-0.5 break-words text-[var(--code-punctuation)]">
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
                      <span key={i} className="block whitespace-pre-wrap break-words">
                        {tokenize(line).map((tok, j) => (
                          <span key={j} className={TOKEN_CLASS[tok.kind] ?? ''}>
                            {tok.text}
                          </span>
                        ))}
                      </span>
                    ))}
                  </div>
                </>
              ) : state.phase === 'idle' ? (
                <p className="font-sans text-xs leading-relaxed text-fd-muted-foreground">
                  Response body appears here after the example runs.
                </p>
              ) : null}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-sans text-xs leading-none text-fd-muted-foreground">
              <span>Preview on home · Real runtime in Playground</span>
              <button
                type="button"
                onClick={async () => {
                  const portableCode = example.source
                    .replace(/import\s+\{\s*listen\s*\}\s+from\s+["']nextrush\/serve["'];?\n?/g, '')
                    .replace(/await\s+listen\(\s*app\s*,\s*\d+\s*\);?/g, 'export default app;');
                  try {
                    const hash = await encodeShareHash({
                      version: 1,
                      track: 'functional',
                      entry: example.filename,
                      files: { [example.filename]: portableCode },
                      request: {
                        method: example.request.method as SandboxHttpMethod,
                        path: example.request.path,
                        headers: {},
                      },
                    });
                    router.push(`/playground${hash}`);
                  } catch {
                    router.push('/playground');
                  }
                }}
                className="ds-focus inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--brand-link)] hover:underline"
              >
                Open in Playground
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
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
