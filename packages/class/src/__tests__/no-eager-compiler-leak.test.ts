import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createApp } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { Service } from '@nextrush/di';
import { HOST_INSPECTION_PORT } from '@nextrush/http-codec/symbols';
import { createRouter } from '@nextrush/router';
import {
  CLASS_OBSERVED_KEY,
  OBSERVE_HANDLE_KEY,
  OBSERVE_RUN_SYNC_SPAN_KEY,
  OBSERVE_SAMPLED_CHECK_KEY,
  OBSERVE_TRACE_SERVICES_KEY,
  OBSERVE_TRACER_CLASS_KEY,
} from '@nextrush/stage-meta';
import type { HostInspectionPort, TelemetryObserver } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { appFetch } from './_test-fetch';
import { Controller, Get, registerControllers } from '../index';

const COMPILER_PLUGIN_KEY = Symbol.for('nextrush.core.compilerPlugin');

describe('@nextrush/class cold compiler isolation', () => {
  it('does not statically import @nextrush/core/compiler from module-bootstrap', () => {
    const src = readFileSync(
      path.resolve(import.meta.dirname, '../module-bootstrap.ts'),
      'utf8',
    );
    expect(src).not.toContain('@nextrush/core/compiler');
    expect(src).not.toContain('registerCompiler');
  });

  it('registers and serves controllers without requiring the cold compiler plugin when telemetry is absent', async () => {
    const host = globalThis as Record<symbol, unknown>;
    const saved = host[COMPILER_PLUGIN_KEY];
    host[COMPILER_PLUGIN_KEY] = undefined;
    try {
      @Controller('/health')
      class HealthController {
        @Get()
        ok() {
          return { ok: true };
        }
      }

      const app = createApp({ router: createRouter() });
      registerControllers(app, [HealthController]);
      await app.ready();

      const res = await appFetch(app, new Request('http://localhost/health'));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      await app.close();
    } finally {
      host[COMPILER_PLUGIN_KEY] = saved;
    }
  });

  it('rebinds class routes to observed handlers on pre-ready() compileApp() and HOST_INSPECTION_PORT.getCompiledRoutes()', async () => {
    registerCompiler();
    const syncSpans: string[] = [];

    class FakeTracer {
      startSpan() {
        return { end() {} };
      }
    }

    @Service()
    class TracedSvc {
      compute() {
        return 'ok';
      }
    }

    @Controller('/pre-ready')
    class PreReadyController {
      static readonly inject = [TracedSvc] as const;
      constructor(private readonly svc: TracedSvc) {}

      @Get('/ping')
      ping() {
        return { value: this.svc.compute() };
      }
    }

    const observer: TelemetryObserver = {
      onRequestStart: () => ({ sampled: true }),
      onStageStart: () => ({}),
      onStageEnd: () => {},
      onRequestEnd: () => {},
    };
    const obsRec = observer as unknown as Record<symbol, unknown>;
    obsRec[OBSERVE_TRACE_SERVICES_KEY] = true;
    obsRec[OBSERVE_SAMPLED_CHECK_KEY] = () => true;
    obsRec[OBSERVE_RUN_SYNC_SPAN_KEY] = <T,>(name: string, fn: () => T): T => {
      syncSpans.push(name);
      return fn();
    };

    const app = createApp({ router: createRouter() });
    app.capabilities.set(OBSERVE_HANDLE_KEY, { [OBSERVE_TRACER_CLASS_KEY]: FakeTracer });
    registerControllers(app, [PreReadyController], { providers: [TracedSvc] });
    app.setTelemetryObserver(observer);

    const port = (app as unknown as Record<symbol, () => HostInspectionPort>)[HOST_INSPECTION_PORT]!();
    const routes = port.getCompiledRoutes().filter((r) => !r.autoHead);
    expect(routes).toHaveLength(1);
    const handler = routes[0]!.handler as unknown as Record<symbol, unknown>;
    expect(handler[CLASS_OBSERVED_KEY]).toBe(true);

    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/pre-ready/ping'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: 'ok' });
    expect(syncSpans.length).toBeGreaterThan(0);
    await app.close();
  });
});
