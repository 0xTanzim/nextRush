'use client';

import { ArrowRight, Check, Copy, FileCode2, FolderOpen } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
import { HighlightedLine } from './syntax-tokens';

export interface ExplorerFileNode {
  readonly id: string;
  readonly path: string;
  readonly folder: string;
  readonly name: string;
  readonly role: string;
  readonly ownership: string;
  readonly importsFrom: readonly string[];
  readonly importedBy: readonly string[];
  readonly snippet: readonly string[];
}

const FUNCTIONAL_FILES: readonly ExplorerFileNode[] = [
  {
    id: 'fn-index',
    path: 'src/index.ts',
    folder: 'src',
    name: 'index.ts',
    role: 'App bootstrap',
    ownership:
      'Creates createApp(), wires global middleware, mounts routers, and boots Bun via @nextrush/adapter-bun.',
    importsFrom: ['src/routes/users.ts', 'src/middleware/auth.ts'],
    importedBy: [],
    snippet: [
      "import { createApp } from 'nextrush';",
      "import { serve } from '@nextrush/adapter-bun';",
      "import { requireAuth } from './middleware/auth';",
      "import { usersRouter } from './routes/users';",
      '',
      'const app = createApp();',
      'app.use(requireAuth());',
      "app.route('/api/users', usersRouter);",
      'await serve(app, { port: 3000 });',
    ],
  },
  {
    id: 'fn-users',
    path: 'src/routes/users.ts',
    folder: 'src/routes',
    name: 'users.ts',
    role: 'Feature router',
    ownership: 'Declares typed segment routes and delegates persistence to service functions.',
    importsFrom: ['src/services/user-store.ts'],
    importedBy: ['src/index.ts'],
    snippet: [
      "import { createRouter } from 'nextrush';",
      "import { findUserById } from '../services/user-store';",
      '',
      'export const usersRouter = createRouter()',
      "  .get('/:id<int>', (ctx) => {",
      '    const user = findUserById(Number(ctx.params.id));',
      '    ctx.json({ user });',
      '  });',
    ],
  },
  {
    id: 'fn-auth',
    path: 'src/middleware/auth.ts',
    folder: 'src/middleware',
    name: 'auth.ts',
    role: 'Request guard middleware',
    ownership: 'Verifies Bearer header and populates ctx.state before downstream handlers.',
    importsFrom: [],
    importedBy: ['src/index.ts'],
    snippet: [
      "import type { Middleware } from 'nextrush';",
      '',
      'export function requireAuth(): Middleware {',
      '  return async (ctx, next) => {',
      "    if (!ctx.get('authorization')) return ctx.json({ code: 'UNAUTHORIZED' }, 401);",
      '    return next();',
      '  };',
      '}',
    ],
  },
  {
    id: 'fn-store',
    path: 'src/services/user-store.ts',
    folder: 'src/services',
    name: 'user-store.ts',
    role: 'Domain module',
    ownership: 'Pure TypeScript data access with zero HTTP or runtime-specific imports.',
    importsFrom: [],
    importedBy: ['src/routes/users.ts'],
    snippet: [
      'export interface UserRecord { id: number; email: string }',
      '',
      'export function findUserById(id: number): UserRecord {',
      "  return { id, email: `user-${id}@nextrush.dev` };",
      '}',
    ],
  },
];

const CLASS_FILES: readonly ExplorerFileNode[] = [
  {
    id: 'cls-main',
    path: 'src/main.ts',
    folder: 'src',
    name: 'main.ts',
    role: 'Bootstrap entrypoint',
    ownership:
      'Registers decorated controllers on a NextRush app via registerControllers() and boots Bun via @nextrush/adapter-bun.',
    importsFrom: ['src/users/users.controller.ts'],
    importedBy: [],
    snippet: [
      "import { createApp } from 'nextrush';",
      "import { serve } from '@nextrush/adapter-bun';",
      "import { registerControllers } from 'nextrush/class';",
      "import { UsersController } from './users/users.controller';",
      '',
      'const app = createApp();',
      'registerControllers(app, [UsersController]);',
      'await serve(app, { port: 3000 });',
    ],
  },
  {
    id: 'cls-controller',
    path: 'src/users/users.controller.ts',
    folder: 'src/users',
    name: 'users.controller.ts',
    role: 'Decorated controller',
    ownership: 'Binds HTTP verbs, @UseGuard, and static inject dependencies from nextrush/class.',
    importsFrom: ['src/users/users.service.ts', 'src/users/role.guard.ts'],
    importedBy: ['src/main.ts'],
    snippet: [
      "import { Controller, Get, Param, UseGuard } from 'nextrush/class';",
      "import { RoleGuard } from './role.guard';",
      "import { UsersService } from './users.service';",
      '',
      "@Controller('/api/users')",
      '@UseGuard(RoleGuard)',
      'export class UsersController {',
      '  static readonly inject = [UsersService] as const;',
      '  constructor(private readonly users: UsersService) {}',
      "  @Get('/:id<int>')",
      "  getById(@Param('id') id: string) { return this.users.find(Number(id)); }",
      '}',
    ],
  },
  {
    id: 'cls-guard',
    path: 'src/users/role.guard.ts',
    folder: 'src/users',
    name: 'role.guard.ts',
    role: 'Authorization guard',
    ownership: 'Implements CanActivate and short-circuits denied requests with HTTP 403.',
    importsFrom: [],
    importedBy: ['src/users/users.controller.ts'],
    snippet: [
      "import { Injectable, type CanActivate, type GuardContext } from 'nextrush/class';",
      '',
      '@Injectable()',
      'export class RoleGuard implements CanActivate {',
      '  canActivate(ctx: GuardContext): boolean {',
      "    return Boolean(ctx.get('authorization'));",
      '  }',
      '}',
    ],
  },
  {
    id: 'cls-service',
    path: 'src/users/users.service.ts',
    folder: 'src/users',
    name: 'users.service.ts',
    role: 'Injectable service',
    ownership: 'Scoped DI provider registered once and injected into controllers by token.',
    importsFrom: [],
    importedBy: ['src/users/users.controller.ts'],
    snippet: [
      "import { Injectable } from 'nextrush/class';",
      '',
      '@Injectable()',
      'export class UsersService {',
      '  find(id: number) {',
      '    return { id, email: `user-${id}@nextrush.dev` };',
      '  }',
      '}',
    ],
  },
];

export function ProjectExplorer({
  initialTrack = 'fn',
}: {
  readonly initialTrack?: 'fn' | 'cls';
}) {
  const [track, setTrack] = useState<'fn' | 'cls'>(initialTrack);
  const files = track === 'fn' ? FUNCTIONAL_FILES : CLASS_FILES;
  const [selectedPath, setSelectedPath] = useState(files[0].path);
  const [copied, setCopied] = useState(false);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.snippet.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const switchTrack = (next: 'fn' | 'cls') => {
    setTrack(next);
    const nextList = next === 'fn' ? FUNCTIONAL_FILES : CLASS_FILES;
    setSelectedPath(nextList[0].path);
  };

  const handleTreeKeyDown = (event: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let target: number | null = null;
    if (event.key === 'ArrowDown') target = (idx + 1) % files.length;
    else if (event.key === 'ArrowUp') target = (idx - 1 + files.length) % files.length;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = files.length - 1;
    if (target === null) return;
    event.preventDefault();
    setSelectedPath(files[target].path);
    itemRefs.current[target]?.focus();
  };

  return (
    <div
      className="not-prose my-5 overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
      style={{ boxShadow: 'var(--ds-shadow-l3)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <FolderOpen className="size-4 text-[var(--ds-fg-muted)]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[var(--ds-fg)]">
            Project structure explorer
          </span>
        </div>

        <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
          <button
            type="button"
            aria-pressed={track === 'fn'}
            onClick={() => switchTrack('fn')}
            className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-[11px] font-semibold transition-colors"
            style={{
              backgroundColor: track === 'fn' ? 'var(--ds-fn-wash)' : 'transparent',
              color: track === 'fn' ? 'var(--ds-fn-text)' : 'var(--ds-fg-muted)',
            }}
          >
            ƒ Functional
          </button>
          <button
            type="button"
            aria-pressed={track === 'cls'}
            onClick={() => switchTrack('cls')}
            className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-[11px] font-semibold transition-colors"
            style={{
              backgroundColor: track === 'cls' ? 'var(--ds-cls-wash)' : 'transparent',
              color: track === 'cls' ? 'var(--ds-cls-text)' : 'var(--ds-fg-muted)',
            }}
          >
            @ Class-Based
          </button>
        </div>
      </div>

      <div className="grid min-w-0 lg:grid-cols-[276px_minmax(0,1fr)]">
        <div
          role="tree"
          aria-label={`${track === 'fn' ? 'Functional' : 'Class-Based'} project files`}
          className="border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-2.5 lg:border-b-0 lg:border-r"
        >
          <div className="px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            {track === 'fn' ? 'nextrush (pure functional)' : 'nextrush/class (pure class)'}
          </div>
          <div className="mt-1 space-y-1">
            {files.map((file, idx) => {
              const selected = file.path === activeFile.path;
              return (
                <button
                  key={file.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="treeitem"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setSelectedPath(file.path)}
                  onKeyDown={(e) => handleTreeKeyDown(e, idx)}
                  className="ds-focus flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors"
                  style={{
                    borderColor: selected
                      ? track === 'fn'
                        ? 'var(--ds-fn-border)'
                        : 'var(--ds-cls-border)'
                      : 'transparent',
                    backgroundColor: selected
                      ? track === 'fn'
                        ? 'var(--ds-fn-wash)'
                        : 'var(--ds-cls-wash)'
                      : 'transparent',
                    color: selected
                      ? track === 'fn'
                        ? 'var(--ds-fn-text)'
                        : 'var(--ds-cls-text)'
                      : 'var(--ds-fg-secondary)',
                  }}
                >
                  <FileCode2 className="size-3.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="break-all font-mono text-[11.5px] font-semibold leading-snug">
                      {file.path}
                    </div>
                    <div className="truncate text-[10.5px] text-[var(--ds-fg-muted)]">
                      {file.role}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex min-w-0 flex-col">
          <div className="space-y-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-2">
                <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
                  TS
                </span>
                <span className="truncate font-mono text-xs font-bold text-[var(--ds-fg)]">
                  {activeFile.path}
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <span className="rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
                  {activeFile.role}
                </span>
                <button
                  type="button"
                  onClick={copyCode}
                  aria-label={`Copy ${activeFile.path}`}
                  className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[10.5px] text-[var(--ds-fg-muted)] transition-colors hover:text-[var(--ds-fg)]"
                >
                  {copied ? <Check className="size-3 text-[var(--ds-ok-text)]" /> : <Copy className="size-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
              {activeFile.ownership}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                  Imports from:
                </span>
                {activeFile.importsFrom.length > 0 ? (
                  activeFile.importsFrom.map((dep) => (
                    <button
                      key={dep}
                      type="button"
                      onClick={() => setSelectedPath(dep)}
                      className="ds-focus inline-flex min-h-6 cursor-pointer items-center gap-1 rounded border border-[var(--ds-line)] bg-[var(--ds-page)] px-1.5 font-mono text-[11px] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
                    >
                      <span>{dep}</span>
                      <ArrowRight className="size-2.5" aria-hidden="true" />
                    </button>
                  ))
                ) : (
                  <span className="font-mono text-[var(--ds-fg-subtle)]">leaf module</span>
                )}
              </div>

              {activeFile.importedBy.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                    Imported by:
                  </span>
                  {activeFile.importedBy.map((parent) => (
                    <button
                      key={parent}
                      type="button"
                      onClick={() => setSelectedPath(parent)}
                      className="ds-focus inline-flex min-h-6 cursor-pointer items-center gap-1 rounded border border-[var(--ds-line)] bg-[var(--ds-page)] px-1.5 font-mono text-[11px] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
                    >
                      <span>{parent}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="ds-thin-scroll flex-1 overflow-x-auto bg-[var(--ds-card)] py-3 font-mono text-[12px] leading-[1.7]">
            {activeFile.snippet.map((line, idx) => (
              <div key={`${activeFile.id}-${idx}`} className="flex min-w-full items-center gap-3 px-4">
                <span className="w-6 shrink-0 select-none border-r border-[var(--ds-line-subtle)] pr-2.5 text-right text-[10.5px] tabular-nums text-[var(--ds-fg-subtle)]">
                  {idx + 1}
                </span>
                <code className="whitespace-pre pr-4">
                  <HighlightedLine text={line || ' '} />
                </code>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
