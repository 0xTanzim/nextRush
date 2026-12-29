import { describe, expect, it, vi } from 'vitest';
import { createLoadShedder, extractLoadShedPath } from '../load-shedder';

describe('createLoadShedder onShed callback', () => {
  it('bypasses a query-bearing exempt path without changing the request target', () => {
    const shedder = createLoadShedder({ maxEventLoopDelayMs: -100, bypassPaths: ['/health'] });
    try {
      expect(shedder?.sheds('/health?ready=1')).toBe(false);
    } finally {
      shedder?.stop();
    }
  });

  it('does not invoke onShed on admitted or bypassed requests', () => {
    const onShed = vi.fn();
    const shedder = createLoadShedder({
      maxEventLoopDelayMs: 60_000,
      bypassPaths: ['/livez', '/_nextrush/metrics'],
      onShed,
    });
    expect(shedder && Object.keys(shedder).sort()).toEqual(['sheds', 'stop']);
    try {
      expect(shedder?.sheds('/api/users')).toBe(false);
      expect(shedder?.sheds('/livez')).toBe(false);
      expect(shedder?.sheds('/_nextrush/metrics?format=json')).toBe(false);
      expect(onShed).not.toHaveBeenCalled();
    } finally {
      shedder?.stop();
    }
  });

  it('invokes onShed with reason "eld" when event-loop delay exceeds threshold', () => {
    const onShed = vi.fn();
    const shedder = createLoadShedder({
      maxEventLoopDelayMs: -100,
      onShed,
    });
    expect(shedder && Object.keys(shedder).sort()).toEqual(['sheds', 'stop']);
    try {
      expect(shedder?.sheds('/api/orders?page=1')).toBe(true);
      expect(onShed).toHaveBeenCalledTimes(1);
      expect(onShed).toHaveBeenCalledWith('/api/orders?page=1', 'eld');
    } finally {
      shedder?.stop();
    }
  });

  it('invokes onShed with reason "rss" when RSS exceeds maxRssRatio', () => {
    const onShed = vi.fn();
    const shedder = createLoadShedder(
      {
        maxEventLoopDelayMs: 60_000,
        maxRssRatio: 0.000001,
        onShed,
      },
      1024
    );
    expect(shedder && Object.keys(shedder).sort()).toEqual(['sheds', 'stop']);
    try {
      expect(shedder?.sheds('/api/heavy')).toBe(true);
      expect(onShed).toHaveBeenCalledTimes(1);
      expect(onShed).toHaveBeenCalledWith('/api/heavy', 'rss');
    } finally {
      shedder?.stop();
    }
  });

  it('samples process.memoryUsage().rss off the request hot path', () => {
    const spy = vi.spyOn(process, 'memoryUsage');
    const shedder = createLoadShedder(
      { maxEventLoopDelayMs: 60_000, maxRssRatio: 0.99 },
      16e9
    );
    try {
      const callsAfterInit = spy.mock.calls.length;
      for (let i = 0; i < 50; i++) {
        shedder?.sheds('/api/items');
      }
      expect(spy.mock.calls.length).toBe(callsAfterInit);
    } finally {
      shedder?.stop();
      spy.mockRestore();
    }
  });
});

describe('extractLoadShedPath', () => {
  it('extracts path and query from absolute URLs', () => {
    expect(extractLoadShedPath('http://localhost:8080/health?ready=1')).toBe('/health?ready=1');
    expect(extractLoadShedPath('https://api.example.com/v1/users')).toBe('/v1/users');
  });

  it('returns root path when an absolute URL has no path slash', () => {
    expect(extractLoadShedPath('http://localhost:8080')).toBe('/');
    expect(extractLoadShedPath('http://localhost:8080?ready=1')).toBe('/');
  });

  it('preserves relative paths and normalizes empty strings to root', () => {
    expect(extractLoadShedPath('/api/users?page=1')).toBe('/api/users?page=1');
    expect(extractLoadShedPath('')).toBe('/');
  });
});
