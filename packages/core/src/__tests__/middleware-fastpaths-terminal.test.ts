import { describe, it, expect } from 'vitest';
import {
  createTwoMiddlewareRunner,
  createThreeMiddlewareRunner,
} from '../middleware-fastpaths.js';
import {
  RESOLVED_PROMISE,
  type Middleware,
} from '@nextrush/types';
import { createMockContext } from './_shared/create-mock-context.js';

describe('middleware-fastpaths terminalLast optimization', () => {
  it('createTwoMiddlewareRunner skips dead restoreNext on terminalLast=true and restores when false', async () => {
    const setNextLog: Array<(() => Promise<void>) | undefined> = [];
    let currentNext: () => Promise<void> = () => Promise.resolve();
    const ctx = createMockContext({
      setNext: (fn: () => Promise<void>) => {
        setNextLog.push(fn);
        currentNext = fn;
      },
      next: () => currentNext(),
    });

    const outer: Middleware = (_c, next) => next();
    const terminal: Middleware = () => undefined;

    const terminalRunner = createTwoMiddlewareRunner(outer, terminal, false, true);
    const r1 = terminalRunner(ctx);
    expect(r1).toBe(RESOLVED_PROMISE);
    expect(setNextLog).toHaveLength(1);

    setNextLog.length = 0;
    const nonTerminalRunner = createTwoMiddlewareRunner(outer, terminal, false, false);
    const r2 = nonTerminalRunner(ctx);
    expect(r2).toBe(RESOLVED_PROMISE);
    expect(setNextLog.length).toBeGreaterThan(1);
  });

  it('createThreeMiddlewareRunner skips dead restoreNext on terminalLast=true and restores when false', async () => {
    const setNextLog: Array<(() => Promise<void>) | undefined> = [];
    let currentNext: () => Promise<void> = () => Promise.resolve();
    const ctx = createMockContext({
      setNext: (fn: () => Promise<void>) => {
        setNextLog.push(fn);
        currentNext = fn;
      },
      next: () => currentNext(),
    });

    const m0: Middleware = (_c, next) => next();
    const m1: Middleware = (_c, next) => next();
    const terminal: Middleware = () => undefined;

    const terminalRunner = createThreeMiddlewareRunner(m0, m1, terminal, false, true);
    const r1 = terminalRunner(ctx);
    expect(r1).toBe(RESOLVED_PROMISE);
    expect(setNextLog).toHaveLength(3);

    setNextLog.length = 0;
    const nonTerminalRunner = createThreeMiddlewareRunner(m0, m1, terminal, false, false);
    const r2 = nonTerminalRunner(ctx);
    expect(r2).toBe(RESOLVED_PROMISE);
    expect(setNextLog.length).toBeGreaterThan(3);
  });
});
