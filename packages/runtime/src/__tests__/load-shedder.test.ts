import { describe, expect, it, vi } from 'vitest';
import { createLoadShedder } from '../load-shedder';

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
});
