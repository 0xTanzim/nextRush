import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import type { ProxyTrust } from '@nextrush/types';
import { createServerlessAdapter } from '../adapter';
import { createAzureHandler } from '../azure';
import { createGoogleHandler } from '../google';
import { createLambdaStreamingHandler } from '../lambda-streaming';
import { apigwV1, type ApiGatewayV1Event } from '../mappers/apigw-v1';
import { apigwV2 } from '../mappers/apigw-v2';
import { azure, type AzureEvent } from '../mappers/azure';
import { gcf, type GcfEvent } from '../mappers/gcf';
import { lambdaFunctionUrl } from '../mappers/lambda-function-url';
import { createVercelHandler } from '../vercel';
import type { ApiGatewayV2Event } from '../mappers/_v2';
import type { EventMapper } from '../types';

const SPOOFED = '203.0.113.9';
const PLATFORM = '198.51.100.42';

function v1Event(
  headers: Record<string, string>,
  sourceIp: string | undefined
): ApiGatewayV1Event {
  return {
    httpMethod: 'GET',
    path: '/ip',
    multiValueHeaders: Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name, [value]])
    ),
    requestContext: sourceIp === undefined ? {} : { identity: { sourceIp } },
  };
}

function v2Event(
  headers: Record<string, string>,
  sourceIp: string | undefined
): ApiGatewayV2Event {
  return {
    version: '2.0',
    rawPath: '/ip',
    headers,
    requestContext: {
      http: sourceIp === undefined ? { method: 'GET', path: '/ip' } : { method: 'GET', path: '/ip', sourceIp },
    },
  };
}

async function resolveIp<E, R>(
  mapper: EventMapper<E, R>,
  proxy: ProxyTrust,
  event: E
): Promise<string> {
  let resolved = '<handler did not run>';
  const app = createApp({ proxy });
  app.use((ctx) => {
    resolved = ctx.ip;
    ctx.json({ ip: ctx.ip });
  });
  const adapter = createServerlessAdapter<E, R>({ mappers: [mapper], provider: mapper.name });
  const res = (await adapter.createHandler(app)(event)) as { statusCode: number };
  expect(res.statusCode).toBe(200);
  return resolved;
}

describe('serverless sourceIp authority over client-supplied X-Forwarded-For', () => {
  it('fails closed in platform handlers when platform peer IP is missing', async () => {
    const spoofedHeaders = {
      'x-forwarded-for': SPOOFED,
      'cf-connecting-ip': SPOOFED,
      'x-real-ip': SPOOFED,
    };
    const createAppWithCapturedIp = (): { app: ReturnType<typeof createApp>; readIp: () => string } => {
      let ip = '<handler did not run>';
      const app = createApp({ proxy: 1 });
      app.use((ctx) => {
        ip = ctx.ip;
        ctx.json({ ip });
      });
      return { app, readIp: () => ip };
    };

    const google = createAppWithCapturedIp();
    let googleBody = '';
    await createGoogleHandler(google.app)(
      { method: 'GET', path: '/ip', headers: spoofedHeaders },
      {
        status: () => undefined,
        setHeader: () => undefined,
        send: (body: string | Uint8Array) => {
          googleBody = typeof body === 'string' ? body : new TextDecoder().decode(body);
        },
      }
    );
    expect(google.readIp()).toBe('');
    expect(JSON.parse(googleBody)).toEqual({ ip: '' });

    const azure = createAppWithCapturedIp();
    await createAzureHandler(azure.app)({
      method: 'GET',
      url: 'http://localhost/ip',
      headers: Object.entries(spoofedHeaders),
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    expect(azure.readIp()).toBe('');

    const vercel = createAppWithCapturedIp();
    const vercelResponse = await createVercelHandler(vercel.app).fetch(
      new Request('http://localhost/ip', { headers: spoofedHeaders })
    );
    expect(vercel.readIp()).toBe('');
    expect(await vercelResponse.json()).toEqual({ ip: '' });

    const lambda = createAppWithCapturedIp();
    const chunks: string[] = [];
    await createLambdaStreamingHandler(lambda.app)(
      {
        version: '2.0',
        rawPath: '/ip',
        headers: spoofedHeaders,
        requestContext: { http: { method: 'GET' } },
      },
      {
        write: (chunk) => { chunks.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk)); },
        end: () => undefined,
      }
    );
    expect(lambda.readIp()).toBe('');
    expect(JSON.parse(chunks.join(''))).toEqual({ ip: '' });
  });

  describe('api gateway v1', () => {
    it('ignores a spoofed X-Forwarded-For when proxy is false', async () => {
      const ip = await resolveIp(
        apigwV1,
        false,
        v1Event({ 'x-forwarded-for': SPOOFED }, PLATFORM)
      );
      expect(ip).toBe(PLATFORM);
      expect(ip).not.toBe(SPOOFED);
    });

    it('ignores a spoofed X-Forwarded-For when proxy is 1', async () => {
      const ip = await resolveIp(apigwV1, 1, v1Event({ 'x-forwarded-for': SPOOFED }, PLATFORM));
      expect(ip).toBe(PLATFORM);
      expect(ip).not.toBe(SPOOFED);
    });

    it('ignores a forged multi-hop chain when proxy is 1', async () => {
      const ip = await resolveIp(
        apigwV1,
        1,
        v1Event({ 'x-forwarded-for': `1.2.3.4, ${SPOOFED}` }, PLATFORM)
      );
      expect(ip).toBe(PLATFORM);
    });

    it('resolves the platform sourceIp when no X-Forwarded-For is present', async () => {
      expect(await resolveIp(apigwV1, false, v1Event({}, PLATFORM))).toBe(PLATFORM);
      expect(await resolveIp(apigwV1, 1, v1Event({}, PLATFORM))).toBe(PLATFORM);
    });

    it('resolves the upstream client from a legitimate two-hop chain', async () => {
      const ip = await resolveIp(
        apigwV1,
        2,
        v1Event({ 'x-forwarded-for': '192.0.2.50' }, PLATFORM)
      );
      expect(ip).toBe('192.0.2.50');
    });

    it('appends the validated platform peer even when client XFF ends with the same IP', async () => {
      const ip = await resolveIp(
        apigwV1,
        2,
        v1Event({ 'x-forwarded-for': `203.0.113.7, ${PLATFORM}` }, PLATFORM)
      );
      expect(ip).toBe(PLATFORM);
      expect(
        await resolveIp(apigwV1, 1, v1Event({ 'x-forwarded-for': `203.0.113.7, ${PLATFORM}` }, PLATFORM))
      ).toBe(PLATFORM);
    });

    it('does not trust a malformed sourceIp as the client address', async () => {
      expect(await resolveIp(apigwV1, false, v1Event({}, '<script>alert(1)</script>'))).toBe('');
      expect(await resolveIp(apigwV1, 1, v1Event({}, '<script>alert(1)</script>'))).toBe('');
    });

    it('ignores client-supplied cf-connecting-ip when proxy is enabled on API Gateway v1', async () => {
      const ip = await resolveIp(
        apigwV1,
        1,
        v1Event({ 'cf-connecting-ip': SPOOFED }, PLATFORM)
      );
      expect(ip).toBe(PLATFORM);
      expect(ip).not.toBe(SPOOFED);
    });

    it('resolves an empty string when the event carries no sourceIp', async () => {
      expect(await resolveIp(apigwV1, false, v1Event({}, undefined))).toBe('');
      expect(await resolveIp(apigwV1, 1, v1Event({}, undefined))).toBe('');
    });

    it('fails closed when sourceIp is missing even with client-authored XFF, CF, and x-real-ip headers', async () => {
      const spoofedHeaders = {
        'x-forwarded-for': SPOOFED,
        'cf-connecting-ip': SPOOFED,
        'x-real-ip': SPOOFED,
      };
      expect(await resolveIp(apigwV1, 1, v1Event(spoofedHeaders, undefined))).toBe('');
      expect(await resolveIp(apigwV1, 2, v1Event(spoofedHeaders, undefined))).toBe('');
      expect(await resolveIp(apigwV1, 1, v1Event(spoofedHeaders, '<script>alert(1)</script>'))).toBe('');
      expect(await resolveIp(apigwV1, 1, v1Event(spoofedHeaders, 'fe80::1%eth0'))).toBe('');
    });
  });

  for (const [name, mapper] of [
    ['api gateway v2', apigwV2],
    ['lambda function url', lambdaFunctionUrl],
  ] as const) {
    describe(name, () => {
      it('ignores a spoofed X-Forwarded-For when proxy is false', async () => {
        const ip = await resolveIp(mapper, false, v2Event({ 'x-forwarded-for': SPOOFED }, PLATFORM));
        expect(ip).toBe(PLATFORM);
        expect(ip).not.toBe(SPOOFED);
      });

      it('ignores a spoofed X-Forwarded-For when proxy is 1', async () => {
        const ip = await resolveIp(mapper, 1, v2Event({ 'x-forwarded-for': SPOOFED }, PLATFORM));
        expect(ip).toBe(PLATFORM);
        expect(ip).not.toBe(SPOOFED);
      });

      it('ignores a forged multi-hop chain when proxy is 1', async () => {
        const ip = await resolveIp(
          mapper,
          1,
          v2Event({ 'x-forwarded-for': `1.2.3.4, ${SPOOFED}` }, PLATFORM)
        );
        expect(ip).toBe(PLATFORM);
      });

      it('resolves the platform sourceIp when no X-Forwarded-For is present', async () => {
        expect(await resolveIp(mapper, false, v2Event({}, PLATFORM))).toBe(PLATFORM);
        expect(await resolveIp(mapper, 1, v2Event({}, PLATFORM))).toBe(PLATFORM);
      });

      it('resolves the upstream client from a legitimate two-hop chain', async () => {
        const ip = await resolveIp(mapper, 2, v2Event({ 'x-forwarded-for': '192.0.2.50' }, PLATFORM));
        expect(ip).toBe('192.0.2.50');
      });

      it('appends the validated platform peer even when client XFF ends with the same IP', async () => {
        const ip = await resolveIp(
          mapper,
          2,
          v2Event({ 'x-forwarded-for': `203.0.113.7, ${PLATFORM}` }, PLATFORM)
        );
        expect(ip).toBe(PLATFORM);
        expect(
          await resolveIp(mapper, 1, v2Event({ 'x-forwarded-for': `203.0.113.7, ${PLATFORM}` }, PLATFORM))
        ).toBe(PLATFORM);
      });

      it('does not trust a malformed sourceIp as the client address', async () => {
        expect(await resolveIp(mapper, false, v2Event({}, '<script>alert(1)</script>'))).toBe('');
        expect(await resolveIp(mapper, 1, v2Event({}, '<script>alert(1)</script>'))).toBe('');
      });

      it('ignores client-supplied cf-connecting-ip when proxy is enabled', async () => {
        const ip = await resolveIp(
          mapper,
          1,
          v2Event({ 'cf-connecting-ip': SPOOFED }, PLATFORM)
        );
        expect(ip).toBe(PLATFORM);
        expect(ip).not.toBe(SPOOFED);
      });

      it('resolves an empty string when the event carries no sourceIp', async () => {
        expect(await resolveIp(mapper, false, v2Event({}, undefined))).toBe('');
        expect(await resolveIp(mapper, 1, v2Event({}, undefined))).toBe('');
      });

      it('fails closed when sourceIp is missing even with client-authored XFF, CF, and x-real-ip headers', async () => {
        const spoofedHeaders = {
          'x-forwarded-for': SPOOFED,
          'cf-connecting-ip': SPOOFED,
          'x-real-ip': SPOOFED,
        };
        expect(await resolveIp(mapper, 1, v2Event(spoofedHeaders, undefined))).toBe('');
        expect(await resolveIp(mapper, 2, v2Event(spoofedHeaders, undefined))).toBe('');
        expect(await resolveIp(mapper, 1, v2Event(spoofedHeaders, '<script>alert(1)</script>'))).toBe('');
        expect(await resolveIp(mapper, 1, v2Event(spoofedHeaders, 'fe80::1%eth0'))).toBe('');
      });
    });
  }

  describe('azure and gcf mappers without platform sourceIp', () => {
    it('fails closed on azure events with spoofed XFF, CF, and x-real-ip headers', async () => {
      const event: AzureEvent = {
        method: 'GET',
        url: '/ip',
        headers: {
          'x-forwarded-for': SPOOFED,
          'cf-connecting-ip': SPOOFED,
          'x-real-ip': SPOOFED,
        },
      };
      for (const proxy of [false, 1, 2] as const) {
        let resolved = '<handler did not run>';
        const app = createApp({ proxy });
        app.use((ctx) => {
          resolved = ctx.ip;
          ctx.json({ ip: ctx.ip });
        });
        const adapter = createServerlessAdapter({ mappers: [azure], provider: 'azure' });
        const res = await adapter.createHandler(app)(event);
        expect(res.status).toBe(200);
        expect(resolved).toBe('');
      }
      expect(azure.platformSourceIp?.(event)).toBe('');
    });

    it('fails closed on gcf events with spoofed XFF, CF, and x-real-ip headers', async () => {
      const event: GcfEvent = {
        method: 'GET',
        path: '/ip',
        headers: {
          'x-forwarded-for': SPOOFED,
          'cf-connecting-ip': SPOOFED,
          'x-real-ip': SPOOFED,
        },
      };
      for (const proxy of [false, 1, 2] as const) {
        const resolved = await resolveIp(gcf, proxy, event);
        expect(resolved).toBe('');
      }
      expect(gcf.platformSourceIp?.(event)).toBe('');
    });
  });
});
