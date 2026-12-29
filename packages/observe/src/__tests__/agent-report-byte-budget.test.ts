import { appFetch } from './_test-fetch';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { observe } from '../index';

const REPORT_SCHEMA = 'nextrush.agent-report.v2';

function reportBytes(report: unknown): number {
  return new TextEncoder().encode(JSON.stringify(report)).byteLength;
}

async function loadedObserve(service: string, routeCount: number) {
  const obs = observe({ service, sample: 1, endpoints: false });
  const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
  for (let i = 0; i < routeCount; i++) {
    app.get(`/route-${String(i)}/:id`, (ctx) => {
      ctx.json({ i });
    });
  }
  await app.ready();
  for (let i = 0; i < routeCount; i++) {
    await appFetch(app, new Request(`http://localhost/route-${String(i)}/abc`));
  }
  await app.close();
  return obs;
}

describe('toAgentReport allocates no encoder and serializes once inside the byte budget', () => {
  it('does not construct a TextEncoder while building an agent report', () => {
    const RealTextEncoder = globalThis.TextEncoder;
    let constructions = 0;
    class CountingTextEncoder extends RealTextEncoder {
      constructor(...args: ConstructorParameters<typeof RealTextEncoder>) {
        super(...args);
        constructions += 1;
      }
    }
    const obs = observe({ service: 'encoder', sample: 1, endpoints: false });
    globalThis.TextEncoder = CountingTextEncoder as unknown as typeof TextEncoder;
    try {
      constructions = 0;
      obs.toAgentReport({ limit: 1, includeSpans: false });
      obs.toAgentReport({ limit: 1, includeSpans: false });
    } finally {
      globalThis.TextEncoder = RealTextEncoder;
    }
    expect(constructions).toBe(0);
  });

  it('runs JSON.stringify over the report exactly once when it fits the budget', () => {
    const spy = vi.spyOn(JSON, 'stringify');
    const obs = observe({ service: 'stringify', sample: 1, endpoints: false });
    try {
      spy.mockClear();
      const report = obs.toAgentReport({ maxBytes: 65_536, includeSpans: false });
      expect(report.schema).toBe(REPORT_SCHEMA);
      const reportSerializations = spy.mock.calls.filter(
        ([value]) => (value as { schema?: string } | null)?.schema === REPORT_SCHEMA,
      ).length;
      expect(reportSerializations).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps enforcing the byte budget through every truncation tier', async () => {
    const obs = await loadedObserve('budget', 40);
    const full = obs.toAgentReport({ maxBytes: 65_536 });
    const budget = 2048;
    expect(reportBytes(full)).toBeGreaterThan(budget);

    const truncated = obs.toAgentReport({ maxBytes: budget });
    expect(truncated.routes).toEqual([]);
    expect(reportBytes(truncated)).toBeLessThanOrEqual(budget);
  });

  it('truncates unbounded service names to satisfy tight byte budgets', () => {
    const obs = observe({ service: 's'.repeat(700), sample: 1, endpoints: false });
    const bounded = obs.toAgentReport({ maxBytes: 768, includeSpans: false });
    expect(reportBytes(bounded)).toBeLessThanOrEqual(768);
    expect(bounded.service.name.length).toBeLessThan(700);
    expect(bounded.service.name.length).toBeGreaterThan(0);

    const floor = obs.toAgentReport({ maxBytes: 512, includeSpans: false });
    expect(floor.service.name).toBe('');
    expect(reportBytes(floor)).toBeLessThan(reportBytes(bounded));

    const baseBytes = reportBytes(floor);
    const emojiObs = observe({ service: '😀'.repeat(10), sample: 1, endpoints: false });
    const exactTwoEmojiBudget = baseBytes + 8;
    const emojiReport = emojiObs.toAgentReport({ maxBytes: exactTwoEmojiBudget, includeSpans: false });
    expect(emojiReport.service.name).toBe('😀😀');
    expect(reportBytes(emojiReport)).toBeLessThanOrEqual(exactTwoEmojiBudget);
  });
});
