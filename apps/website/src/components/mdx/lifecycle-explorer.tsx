'use client';

import { Fragment, useState } from 'react';

const LIFECYCLE_STAGES = [
  {
    name: 'Starting',
    detail:
      'serve() boots the application and resolves readiness. Nothing is reachable yet — app.ready() is the transition that moves the server to Ready.',
  },
  {
    name: 'Ready',
    detail:
      'The server is up and accepting requests. It stays here between requests — and it is also the state a shutdown signal interrupts first.',
  },
  {
    name: 'Handling',
    detail:
      'A request is in flight. Its response has to finish before the process may exit — that guarantee is what draining protects.',
  },
  {
    name: 'Draining',
    detail:
      'On SIGTERM or SIGINT the server stops accepting new work, lets in-flight requests finish (or times out), and only then exits. That is what makes zero-drop deploys behind an orchestrator possible.',
  },
] as const;

const APP_STAGES = [
  {
    name: 'Configuring',
    detail:
      'createApp() lands here. use(), route(), and extend() all work in this state — and only here. Configuration only moves forward.',
  },
  {
    name: 'Booting',
    detail:
      "ready() runs every registered extension's setup() once, in registration order, and mounts the app-owned router last — so routes run after every middleware.",
  },
  {
    name: 'Ready',
    detail:
      'Configuration is frozen: use(), route(), and extend() throw from now on. There is no arrow back to Configuring — the application answers every “what’s registered?” question the same way for the rest of its life.',
  },
  {
    name: 'Listening',
    detail:
      'start() begins accepting traffic. listen() calls ready() then start() for you, so the common path never reaches this state by hand.',
  },
  {
    name: 'ShuttingDown',
    detail:
      'close() destroys extensions in reverse registration order — dependents are torn down before the things they depend on — then the process can exit.',
  },
] as const;

export function AppLifecycleExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = APP_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Application lifecycle states</legend>
        {APP_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < APP_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

export function LifecycleExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(1);
  const stage = LIFECYCLE_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Server lifecycle states</legend>
        {LIFECYCLE_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < LIFECYCLE_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const ONION_STAGES = [
  {
    name: '1 · before',
    detail:
      'Middleware 1 (Logger) opens first: it runs its before code, then awaits ctx.next(). It stays active for the entire request because it is the outermost layer.',
  },
  {
    name: '2 · before',
    detail:
      'Middleware 2 (Auth) runs its before code inside Logger, then awaits ctx.next() to hand off deeper.',
  },
  {
    name: 'Handler',
    detail:
      'The handler builds the response at the deepest layer — everything before this point was travelling inward.',
  },
  {
    name: '2 · after',
    detail:
      'Auth resumes after ctx.next() resolves: its after code runs on the way back out, in reverse registration order.',
  },
  {
    name: '1 · after',
    detail:
      'Logger finishes last and the response leaves the pipeline. Middleware 1 opened first and closed last — the onion in one sentence.',
  },
] as const;

export function OnionExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = ONION_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Onion execution order</legend>
        {ONION_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 font-mono text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 font-mono text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < ONION_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const TRIE_STAGES = [
  {
    name: 'GET /health → O(1)',
    detail:
      'A route with no :param or * never walks the tree: GET /health is resolved by a single hash-map lookup. Most routes in a real app are static, so most matches end here.',
  },
  {
    name: '1 · users',
    detail:
      'Matching GET /users/42/posts descends segment by segment: users first — one node per segment, not per character.',
  },
  {
    name: '2 · :id captures 42',
    detail:
      'The :id node captures 42 into ctx.params as it descends. Parameter names and values always preserve their original case.',
  },
  {
    name: '3 · posts',
    detail:
      'One more descent level: posts. The walk has cost only what the URL depth demanded — never how many routes are registered.',
  },
  {
    name: 'Handler + params',
    detail:
      "That node's handler runs with { id: '42' } — the same cost shape whether the app has ten routes or two thousand.",
  },
] as const;

export function TrieExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = TRIE_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Trie matching steps</legend>
        {TRIE_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 font-mono text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 font-mono text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < TRIE_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const THROW_WAYS = [
  {
    name: 'throw new NotFoundError()',
    code: "if (!user) throw new NotFoundError('User not found');",
    detail:
      'Throw a typed class directly. The class fixes the status (404) and the code (NOT_FOUND) — the handler declares what went wrong and stops there.',
  },
  {
    name: 'ctx.throw(404, ...)',
    code: "if (!user) ctx.throw(404, 'User not found');",
    detail:
      'ctx.throw(status, message?) constructs and throws an HttpError for you — a shorthand for the same typed error.',
  },
  {
    name: 'ctx.assert(user, 404, ...)',
    code: "ctx.assert(user, 404, 'User not found');",
    detail:
      'ctx.assert(condition, status, message?) throws the same HttpError when the condition is falsy — the guard-clause form.',
  },
] as const;

export function ThrowWaysExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = THROW_WAYS[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Three ways to throw the same error</legend>
        {THROW_WAYS.map((s, i) => {
          const isActive = i === selected;
          return (
            <div key={s.name}>
              <button
                type="button"
                aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                onClick={() => setSelected(i)}
                className={
                  isActive
                    ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 font-mono text-xs font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                    : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 font-mono text-xs font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                }
              >
                {isActive ? (
                  <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                ) : null}
                {s.name}
              </button>
            </div>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--ink-code)] px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--editor-fg)]">
          {stage.code}
        </pre>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
      <p className="mt-2 text-xs text-[var(--text-muted)]">
        All three produce an identical 404 response — pick the style your codebase already uses.
      </p>
    </div>
  );
}

const EXT_STAGES = [
  {
    name: 'Queued at extend()',
    detail:
      'app.extend(events()) only queues the extension and checks its name for a collision. No code runs yet — setup() has NOT run, and app.events does not exist yet.',
  },
  {
    name: 'Booted at ready()',
    detail:
      "await app.ready() walks the list in registration order: for each extension it builds an ExtensionContext and awaits setup(ctx), which attaches app.events via ctx.decorate('events', emitter).",
  },
  {
    name: 'Serving requests',
    detail:
      'Configuration is now frozen — use(), route(), and extend() throw if called afterward. Handlers use app.events.emit(...) against stable, already-booted infrastructure.',
  },
  {
    name: 'Destroyed at close()',
    detail:
      'await app.close() runs destroy() in reverse registration order via Promise.allSettled — emitter.clear() — so one failing teardown never blocks the rest.',
  },
] as const;

export function ExtensionExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = EXT_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Extension lifecycle stages</legend>
        {EXT_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < EXT_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const SCOPE_STAGES = [
  {
    name: 'Registered',
    detail:
      '@Service({ scope }) records metadata only — no instance exists yet. Decorating a class constructs nothing; construction happens the first time something calls resolve().',
  },
  {
    name: 'Singleton',
    detail:
      'The default scope: constructed once, cached for the app lifetime, and reused by every later resolve. Built at most once and shared app-wide.',
  },
  {
    name: 'Transient',
    detail:
      'Constructed fresh on every resolve and never cached. A new instance each time — which is not the same as once per request.',
  },
  {
    name: 'Request',
    detail:
      'Constructed once per request child container and shared within that request, then discarded when the request ends. Request scope bubbles: anything transitively depending on a request-scoped class becomes effectively request-scoped too.',
  },
] as const;

export function ScopesExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = SCOPE_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">DI scope lifetimes</legend>
        {SCOPE_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < SCOPE_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const CLS_TIMELINE = [
  {
    name: 't=0ms · Ana starts',
    detail:
      "Ana sets currentUser = 'Ana', logs it, then hits await and pauses for 20ms (her simulated DB query).",
  },
  {
    name: 't=0ms · Ben overwrites',
    detail:
      "While Ana is waiting, Ben starts and overwrites the shared variable to 'Ben', logs it, and pauses for 5ms.",
  },
  {
    name: 't=5ms · Ben wakes',
    detail: "Ben wakes first, logs 'Ben', and finishes — correctly, by luck of timing.",
  },
  {
    name: 't=20ms · Ana wakes — the bug',
    detail:
      "Ana resumes after her await and reads the shared variable, which is still 'Ben'. Ana thinks she is Ben — the shared-variable bug CLS exists to prevent.",
  },
] as const;

export function ClsTimelineExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = CLS_TIMELINE[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Shared variable timeline</legend>
        {CLS_TIMELINE.map((s, i) => {
          const isActive = i === selected;
          const isBug = i === CLS_TIMELINE.length - 1;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? `inline-flex items-center rounded-full px-3 py-2.5 min-h-11 font-mono text-xs font-semibold ring-1 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2 ${
                          isBug
                            ? 'bg-[color-mix(in_srgb,var(--status-danger)_14%,transparent)] text-[var(--status-danger-text)] ring-[color-mix(in_srgb,var(--status-danger)_40%,transparent)]'
                            : 'bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] text-[var(--text-primary)] ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)]'
                        }`
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 font-mono text-xs font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-current" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < CLS_TIMELINE.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className={`mt-3 min-h-[6.5rem] rounded-xl px-4 py-3 ${
          selected === CLS_TIMELINE.length - 1
            ? 'border border-[color-mix(in_srgb,var(--status-danger)_35%,transparent)] bg-[color-mix(in_srgb,var(--status-danger)_6%,var(--color-fd-card))]'
            : 'bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]'
        }`}
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const GUARD_STAGES = [
  {
    name: 'AuthGuard runs',
    detail:
      'The runner awaits each guard in order. AuthGuard returns a boolean or throws. Returning false ends the request here with a 403 GuardForbiddenError — the handler never runs. A thrown error (e.g. UnauthorizedError) propagates unchanged with its own status (401).',
  },
  {
    name: 'RoleGuard runs',
    detail:
      'Only after AuthGuard returns true does the runner move on. RoleGuard reads the verified user AuthGuard attached to ctx.state — reverse the two and it rejects everyone.',
  },
  {
    name: 'Handler reached',
    detail:
      'All guards passed: the handler runs and returns its response. The handler is reached only down the all-true path — the first false or thrown error ends the request.',
  },
] as const;

export function GuardChainExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = GUARD_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Guard chain execution</legend>
        {GUARD_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < GUARD_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const INTERCEPTOR_STAGES = [
  {
    name: 'Class · before',
    detail:
      'The class interceptor (outer layer) runs its before code — e.g. start a timer — then calls next().',
  },
  {
    name: 'Method · before',
    detail:
      'The method interceptor (inner layer) runs its before code, then calls next() to run the real method.',
  },
  {
    name: 'Handler returns',
    detail: 'The handler runs at the center and returns its raw return value.',
  },
  {
    name: 'Method · after',
    detail:
      'The method interceptor resumes after next() resolves — it may transform the value before handing it up.',
  },
  {
    name: 'Class · after',
    detail:
      'The class interceptor resumes last — e.g. set X-Response-Time — and its return value becomes the final result sent to response handling.',
  },
] as const;

export function InterceptorExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = INTERCEPTOR_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Interceptor execution order</legend>
        {INTERCEPTOR_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < INTERCEPTOR_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const FILTER_STAGES = [
  {
    name: 'Handler throws',
    detail:
      'A guard, parameter resolution, or the method body throws — the filter runner catches it. Both branches start exactly here.',
  },
  {
    name: 'Match → filter responds',
    detail:
      "If a filter's @Catch types match (instanceof, subclasses included), the runner resolves it from DI and calls catch(error, ctx) — it sets status and sends its own JSON shape.",
  },
  {
    name: 'No match → default',
    detail:
      'If no attached filter matches, the runner rethrows unchanged to the default HttpError handling — the same status and body as with no filters attached. Not a failure: the runner stepping aside.',
  },
] as const;

export function FilterFlowExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = FILTER_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Filter matching flow</legend>
        {FILTER_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < FILTER_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const HOOK_STAGES = [
  {
    name: 'Created',
    detail:
      'createApp() lands the application in Created. Nothing has booted yet — constructors have not run your setup, and no hook has fired.',
  },
  {
    name: 'Initializing · onInit',
    detail:
      'serve(app), app.ready(), or reg.init() moves through Initializing: onInit runs in dependency order (Db: connecting, then Cache: warming) before Ready is reached.',
  },
  {
    name: 'Ready',
    detail:
      'The self-loop is the point: the app passes through Ready once and stays there for its entire run, while the request lifecycle repeats independently per request — including OnRequestEnd reverse-topological disposal.',
  },
  {
    name: 'ShuttingDown · onShutdown',
    detail:
      'A serve() signal (or compiled.shutdown({ timeout })) enters ShuttingDown: onShutdown runs in reverse order (Cache: flushing, then Db: closing), timeout-bounded, before Closed.',
  },
] as const;

export function HookLifecycleExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = HOOK_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Application lifecycle hook stages</legend>
        {HOOK_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < HOOK_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const JOURNEY_STAGES = [
  {
    name: 'Adapter builds ctx',
    detail:
      'The platform hands the adapter a native request; the adapter constructs one ctx, parsing method, path, query, headers, and client IP up front.',
  },
  {
    name: 'Pipeline runs',
    detail:
      'createApp folds every registered middleware into a single function with compose(). Each layer runs its before code, calls ctx.next(), and — after everything downstream settles — runs its after code. That inversion is the onion model.',
  },
  {
    name: 'Router matches',
    detail:
      'The app-owned router is mounted last, so it sees a fully assembled ctx. On a match it sets ctx.params and runs your handler; on a miss it sets ctx.status = 404 and calls next(). The router is the innermost middleware — anything registered after it never gets a turn.',
  },
  {
    name: 'Handler responds',
    detail:
      'It reads ctx.params / ctx.body and sends through ctx.json(), ctx.send(), or ctx.html().',
  },
  {
    name: 'Adapter writes back',
    detail:
      'After the onion unwinds, the adapter serializes ctx back into a native response. If nothing in the pipeline responded, it sends a fallback: { "error": "Not Found" } for a 404, otherwise an empty body with the current ctx.status.',
  },
] as const;

export function RequestJourneyExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(2);
  const stage = JOURNEY_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Request journey stages</legend>
        {JOURNEY_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < JOURNEY_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const MAPPER_STAGES = [
  {
    name: 'Platform event',
    detail:
      'The platform runtime (Lambda / GCF / Azure) hands the Tier-1 handler a platform event as JSON — a shape nothing like a Web Request.',
  },
  {
    name: 'resolveMapper',
    detail:
      "The handler asks resolveMapper which EventMapper owns this event — by explicit provider name, or by each mapper's detect().",
  },
  {
    name: 'toRequest',
    detail:
      'The mapper translates the event into a Web-standard Request — the same object the edge fetch engine already knows how to run.',
  },
  {
    name: 'App handler',
    detail:
      'The fetch engine builds Context and runs your handler — you only ever see ctx.method, ctx.json(...), exactly like on Node or Cloudflare Workers.',
  },
  {
    name: 'fromResponse',
    detail:
      "fromResponse(response, event) turns your Response back into the platform's expected result shape, and the handler returns the JSON result. This happens on every invocation, not once at cold start.",
  },
] as const;

export function MapperJourneyExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(2);
  const stage = MAPPER_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Event mapping journey</legend>
        {MAPPER_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 font-mono text-xs font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 font-mono text-xs font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < MAPPER_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const STREAM_STAGES = [
  {
    name: 'POST /chat',
    detail:
      'The client POSTs to /chat. The handler starts the completion with the writer\'s signal wired in, so disconnecting the client can abort the upstream call.',
  },
  {
    name: 'Tokens stream',
    detail:
      'While tokens remain, each one is forwarded immediately as data: token over the same still-open connection — several messages, one connection.',
  },
  {
    name: 'Client leaves → abort',
    detail:
      'If the tab closes early, the connection-closed event fires writer.signal and the handler aborts the upstream generation instead of running it to completion for nobody.',
  },
  {
    name: 'Complete → closes',
    detail:
      'Otherwise generation completes, the handler signals the writer, and the connection closes. A streaming response has two ways to end, not one.',
  },
] as const;

export function StreamFlowExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(1);
  const stage = STREAM_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Streaming response flow</legend>
        {STREAM_STAGES.map((s, i) => {
          const isActive = i === selected;
          const isAbort = i === 2;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? `inline-flex items-center rounded-full px-3 py-2.5 min-h-11 text-sm font-semibold ring-1 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2 ${
                          isAbort
                            ? 'bg-[color-mix(in_srgb,var(--status-danger)_14%,transparent)] text-[var(--status-danger-text)] ring-[color-mix(in_srgb,var(--status-danger)_40%,transparent)]'
                            : 'bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] text-[var(--text-primary)] ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)]'
                        }`
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-current" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < STREAM_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className={`mt-3 min-h-[6.5rem] rounded-xl px-4 py-3 ${
          selected === 2
            ? 'border border-[color-mix(in_srgb,var(--status-danger)_35%,transparent)] bg-[color-mix(in_srgb,var(--status-danger)_6%,var(--color-fd-card))]'
            : 'bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]'
        }`}
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

const MODULE_STAGES = [
  {
    name: 'Imports walked',
    detail:
      'registerModule visits imports depth-first, deduplicating repeated module references (diamond imports) and guarding against import cycles. Two distinct @Module classes sharing a class name throw ModuleCollisionError.',
  },
  {
    name: 'Providers registered',
    detail:
      'Bare classes use their @Service scope (or singleton if undecorated); token bindings use the flat { provide, useClass | useValue | useFactory, inject?, scope?, multi? } shape in the shared container.',
  },
  {
    name: 'Visibility enforced',
    detail:
      'container.compile({ modules }) checks every dependency edge against imports, exports, and global: true — injecting a non-exported provider from another module fails boot with ModuleVisibilityError, with zero per-request overhead.',
  },
  {
    name: 'Routes mounted',
    detail:
      'Every module’s controllers mount onto the app in the same registerModule call — /api/users and /api/billing from sibling feature modules land on one app.',
  },
] as const;

export function ModulesExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = MODULE_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Module registration stages</legend>
        {MODULE_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  aria-pressed={isActive}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < MODULE_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl bg-[color-mix(in_srgb,var(--brand-wash)_50%,var(--color-fd-card))] px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}
