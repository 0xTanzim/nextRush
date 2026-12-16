'use client';

import { RotateCcw } from 'lucide-react';
import { Fragment, useState } from 'react';

interface Task {
  id: number;
  title: string;
  done: boolean;
}

interface PlaygroundResponse {
  status: number;
  label: string;
  body: unknown;
}

interface LogEntry {
  method: string;
  path: string;
  status: number;
}

function errorBody(error: string, message: string, code: string, status: number) {
  return { schema: 'nextrush.error.v1', error, message, code, status };
}

const sendButtonClass =
  'inline-flex shrink-0 items-center rounded-full bg-[var(--brand-solid)] px-3 py-1 text-xs font-semibold text-[var(--on-brand)] transition-colors hover:bg-[var(--brand-hover)] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2';

const inputClass =
  'min-w-0 rounded-md border border-[var(--border-default)] bg-[var(--surface-card)] px-2 py-1 font-mono text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-0';

function statusTone(status: number): string {
  if (status === 201 || status === 200) {
    return 'bg-[color-mix(in_srgb,var(--status-success)_16%,transparent)] text-[var(--status-success-text)]';
  }
  if (status === 400) {
    return 'bg-[color-mix(in_srgb,var(--status-warning)_16%,transparent)] text-[var(--status-warning-text)]';
  }
  return 'bg-[color-mix(in_srgb,var(--status-danger)_14%,transparent)] text-[var(--status-danger-text)]';
}

export function LiveTaskApi() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [nextId, setNextId] = useState(1);
  const [title, setTitle] = useState('Write the docs');
  const [taskId, setTaskId] = useState('1');
  const [response, setResponse] = useState<PlaygroundResponse | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);

  const record = (entry: LogEntry, resp: PlaygroundResponse) => {
    setResponse(resp);
    setLog((prev) => [entry, ...prev].slice(0, 6));
  };

  const postTask = () => {
    const trimmed = title.trim();
    if (!trimmed) {
      record(
        { method: 'POST', path: '/tasks', status: 400 },
        {
          status: 400,
          label: 'Bad Request',
          body: errorBody('BadRequestError', 'title is required', 'BAD_REQUEST', 400),
        },
      );
      return;
    }
    const task: Task = { id: nextId, title: trimmed, done: false };
    setTasks((prev) => [...prev, task]);
    setNextId(nextId + 1);
    setTaskId(String(task.id));
    record(
      { method: 'POST', path: '/tasks', status: 201 },
      { status: 201, label: 'Created', body: task },
    );
  };

  const getAll = () => {
    record(
      { method: 'GET', path: '/tasks', status: 200 },
      { status: 200, label: 'OK', body: tasks },
    );
  };

  const getOne = () => {
    const task = tasks.find((t) => t.id === Number(taskId));
    if (!task) {
      record(
        { method: 'GET', path: `/tasks/${taskId}`, status: 404 },
        {
          status: 404,
          label: 'Not Found',
          body: errorBody('NotFoundError', 'Task not found', 'NOT_FOUND', 404),
        },
      );
      return;
    }
    record(
      { method: 'GET', path: `/tasks/${task.id}`, status: 200 },
      { status: 200, label: 'OK', body: task },
    );
  };

  const reset = () => {
    setTasks([]);
    setNextId(1);
    setTitle('Write the docs');
    setTaskId('1');
    setResponse(null);
    setLog([]);
  };

  return (
    <div className="not-prose my-6 overflow-hidden rounded-xl bg-[var(--color-fd-card)] ring-1 ring-[color-mix(in_srgb,var(--color-fd-border)_75%,transparent)]">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[color-mix(in_srgb,var(--color-fd-muted)_40%,var(--color-fd-card))] px-4 py-2.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
            Task API · live shape
          </span>
          <span className="inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-500)_14%,transparent)] px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wide text-[var(--brand-link)]">
            Interactive — runs in your browser
          </span>
        </span>
        <span className="flex items-center gap-3">
          <span className="font-mono text-xs text-[var(--text-secondary)]">localhost:8080</span>
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[color-mix(in_srgb,var(--color-fd-muted)_55%,transparent)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-1"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Reset
          </button>
        </span>
      </div>

      <div className="space-y-3 px-4 py-3.5">
        <form
          className="flex flex-wrap items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--status-success)_6%,transparent)] px-3 py-2.5 ring-1 ring-[color-mix(in_srgb,var(--status-success)_18%,transparent)]"
          onSubmit={(e) => {
            e.preventDefault();
            postTask();
          }}
        >
          <span className="flex items-center gap-2 font-mono text-sm">
            <span className="inline-flex rounded-md bg-[color-mix(in_srgb,var(--status-success)_10%,transparent)] px-2 py-0.5 text-xs font-bold tracking-wide text-[var(--status-success-text)]">
              POST
            </span>
            <span className="font-medium text-[var(--text-primary)]">/tasks</span>
          </span>
          <label className="sr-only" htmlFor="live-task-title">
            Task title
          </label>
          <input
            id="live-task-title"
            className={`${inputClass} flex-1 sm:max-w-56`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Task title"
          />
          <span className="ml-auto hidden font-mono text-xs text-[var(--text-muted)] sm:inline">
            → 201 Created
          </span>
          <button type="submit" className={sendButtonClass}>
            Send
          </button>
        </form>

        <form
          className="flex flex-wrap items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--status-info)_6%,transparent)] px-3 py-2.5 ring-1 ring-[color-mix(in_srgb,var(--status-info)_18%,transparent)]"
          onSubmit={(e) => {
            e.preventDefault();
            getAll();
          }}
        >
          <span className="flex items-center gap-2 font-mono text-sm">
            <span className="inline-flex rounded-md bg-[color-mix(in_srgb,var(--status-info)_12%,transparent)] px-2 py-0.5 text-xs font-bold tracking-wide text-[var(--status-info-text)]">
              GET
            </span>
            <span className="font-medium text-[var(--text-primary)]">/tasks</span>
          </span>
          <span className="text-xs text-[var(--text-muted)]">every task</span>
          <span className="ml-auto hidden font-mono text-xs text-[var(--text-muted)] sm:inline">→ 200 OK</span>
          <button type="submit" className={sendButtonClass}>
            Send
          </button>
        </form>

        <form
          className="flex flex-wrap items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--status-info)_6%,transparent)] px-3 py-2.5 ring-1 ring-[color-mix(in_srgb,var(--status-info)_18%,transparent)]"
          onSubmit={(e) => {
            e.preventDefault();
            getOne();
          }}
        >
          <span className="flex items-center gap-2 font-mono text-sm">
            <span className="inline-flex rounded-md bg-[color-mix(in_srgb,var(--status-info)_12%,transparent)] px-2 py-0.5 text-xs font-bold tracking-wide text-[var(--status-info-text)]">
              GET
            </span>
            <span className="font-medium text-[var(--text-primary)]">/tasks/</span>
          </span>
          <label className="sr-only" htmlFor="live-task-id">
            Task id
          </label>
          <input
            id="live-task-id"
            className={`${inputClass} w-20`}
            value={taskId}
            onChange={(e) => setTaskId(e.target.value)}
            inputMode="text"
            aria-describedby="live-task-id-hint"
          />
          <span id="live-task-id-hint" className="text-xs text-[var(--text-muted)]">
            try 999 for a real 404
          </span>
          <span className="ml-auto hidden font-mono text-xs text-[var(--text-muted)] sm:inline">
            → 200 or 404
          </span>
          <button type="submit" className={sendButtonClass}>
            Send
          </button>
        </form>

        <div aria-live="polite">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Response
            </span>
            {log[0] ? (
              <span className="font-mono text-xs text-[var(--text-secondary)]">
                {log[0].method} {log[0].path}
              </span>
            ) : null}
            {response ? (
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${statusTone(response.status)}`}
              >
                {response.status}
                <span className="font-sans font-medium">{response.label}</span>
              </span>
            ) : null}
          </div>
          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--ink-code)] px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--editor-fg)]">
            {response ? (
              JSON.stringify(response.body, null, 2)
            ) : (
              <span className="text-[var(--editor-muted)]">
                Send a request above to see the response here.
              </span>
            )}
          </pre>
        </div>

        {log.length > 0 ? (
          <ul aria-label="Recent requests" className="flex flex-wrap gap-1.5">
            {log.map((entry, i) => (
              <li
                key={`${entry.method}-${entry.path}-${entry.status}-${i}`}
                className="rounded-full bg-[color-mix(in_srgb,var(--color-fd-muted)_45%,transparent)] px-2 py-0.5 font-mono text-[0.7rem] text-[var(--text-secondary)]"
              >
                {entry.method} {entry.path} → <span className="font-semibold">{entry.status}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

const PIPELINE_STAGES = [
  {
    name: 'Adapter',
    detail:
      'Starts the server and hands every incoming request to your app. In Part 1 this is listen() — the same app can later run on Bun, Deno, or the edge by swapping only the adapter.',
  },
  {
    name: 'Middleware',
    detail:
      'Runs code before your routes match. In Part 2, the json() middleware parses the JSON body so handlers can read ctx.body.',
  },
  {
    name: 'Router',
    detail:
      'Matches the method and path to the right handler, and pulls route params like :id into ctx.params.',
  },
  {
    name: 'Handler',
    detail:
      'Your code. It reads ctx, does the work, and replies with helpers like ctx.json(). Everything you write in this tutorial lives here.',
  },
  {
    name: 'Context',
    detail:
      'The ctx object every handler receives: body, params, query, and headers — plus helpers to reply (ctx.json) and to fail cleanly (ctx.throw).',
  },
  {
    name: 'Errors',
    detail:
      'Thrown errors become real HTTP responses at the edge of the pipeline. A missing task is a clean 404 — not a crash, and not an empty 200.',
  },
] as const;

export function PipelineExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = PIPELINE_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Request pipeline stages</legend>
        {PIPELINE_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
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
              {i < PIPELINE_STAGES.length - 1 ? (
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
        className="mt-3 min-h-[6.5rem] rounded-xl border border-[color-mix(in_srgb,var(--color-fd-border)_80%,transparent)] bg-[var(--color-fd-card)] px-4 py-3"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}
