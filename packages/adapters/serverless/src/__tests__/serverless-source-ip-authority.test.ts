import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import type { ProxyTrust } from '@nextrush/types';
import { createServerlessAdapter } from '../adapter';
import { apigwV1, type ApiGatewayV1Event } from '../mappers/apigw-v1';
import { apigwV2 } from '../mappers/apigw-v2';
import { lambdaFunctionUrl } from '../mappers/lambda-function-url';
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
  const res = await adapter.createHandler(app)(event);
  expect(res.statusCode).toBe(200);
  return resolved;
}

describe('serverless sourceIp authority over client-supplied X-Forwarded-For', () => {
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

    it('does not duplicate a platform hop the gateway already appended', async () => {
      const ip = await resolveIp(
        apigwV1,
        2,
        v1Event({ 'x-forwarded-for': `203.0.113.7, ${PLATFORM}` }, PLATFORM)
      );
      expect(ip).toBe('203.0.113.7');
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

      it('does not duplicate a platform hop the gateway already appended', async () => {
        const ip = await resolveIp(
          mapper,
          2,
          v2Event({ 'x-forwarded-for': `203.0.113.7, ${PLATFORM}` }, PLATFORM)
        );
        expect(ip).toBe('203.0.113.7');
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
    });
  }
});
