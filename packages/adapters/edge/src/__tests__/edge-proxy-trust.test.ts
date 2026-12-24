import { createApp } from '@nextrush/core';
import { describe, expect, it } from 'vitest';
import {
  createCloudflareHandler,
  createFetchHandler,
  createNetlifyHandler,
  createVercelHandler,
} from '../adapter';
import { EdgeContext } from '../context';

function createIpEchoApp(proxy: number | string[] | false = 1) {
  const app = createApp({ proxy });
  app.use((ctx) => {
    ctx.json({ ip: ctx.ip });
  });
  return app;
}

describe('edge adapter proxy trust hardening', () => {
  it('fails fast at adapter construction for unsupported proxy CIDR arrays', () => {
    const app = createIpEchoApp(['10.0.0.0/8']);

    expect(() => createFetchHandler(app)).toThrowError(
      expect.objectContaining({ code: 'EDGE_PROXY_CIDR_UNSUPPORTED', status: 500 })
    );
    expect(() => createCloudflareHandler(app)).toThrowError(
      expect.objectContaining({ code: 'EDGE_PROXY_CIDR_UNSUPPORTED', status: 500 })
    );
    expect(() => createVercelHandler(app)).toThrowError(
      expect.objectContaining({ code: 'EDGE_PROXY_CIDR_UNSUPPORTED', status: 500 })
    );
    expect(() => createNetlifyHandler(app)).toThrowError(
      expect.objectContaining({ code: 'EDGE_PROXY_CIDR_UNSUPPORTED', status: 500 })
    );
  });

  it('does not trust cf-connecting-ip by default on Vercel or Netlify aliases', async () => {
    const req = () =>
      new Request('http://localhost/', {
        headers: {
          'cf-connecting-ip': '203.0.113.99',
          'x-forwarded-for': '198.51.100.12',
        },
      });

    const vercel = createVercelHandler(createIpEchoApp(1));
    const vercelRes = await vercel(req());
    expect(await vercelRes.json()).toEqual({ ip: '198.51.100.12' });

    const netlify = createNetlifyHandler(createIpEchoApp(1));
    const netlifyRes = await netlify(req());
    expect(await netlifyRes.json()).toEqual({ ip: '198.51.100.12' });
  });

  it('does not trust cf-connecting-ip for a bare handler with no detected platform', async () => {
    const handler = createFetchHandler(createIpEchoApp(1));
    const response = await handler(
      new Request('http://localhost/', {
        headers: {
          'cf-connecting-ip': '203.0.113.99',
          'x-forwarded-for': '198.51.100.12',
        },
      })
    );

    expect(await response.json()).toEqual({ ip: '198.51.100.12' });
  });

  it('allows explicit cloudflare opt-in on Vercel and Netlify aliases', async () => {
    const req = () =>
      new Request('http://localhost/', {
        headers: {
          'cf-connecting-ip': '203.0.113.99',
          'x-forwarded-for': '198.51.100.12',
        },
      });

    const vercel = createVercelHandler(createIpEchoApp(1), { cloudflare: true });
    expect(await (await vercel(req())).json()).toEqual({ ip: '203.0.113.99' });

    const netlify = createNetlifyHandler(createIpEchoApp(1), { cloudflare: true });
    expect(await (await netlify(req())).json()).toEqual({ ip: '203.0.113.99' });
  });

  it('preserves cf-connecting-ip trust on Cloudflare handler and honors explicit opt-out', async () => {
    const req = () =>
      new Request('http://localhost/', {
        headers: {
          'cf-connecting-ip': '203.0.113.99',
          'x-forwarded-for': '198.51.100.12',
        },
      });

    const cfDefault = createCloudflareHandler(createIpEchoApp(1));
    expect(
      await (await cfDefault.fetch(req(), {}, { waitUntil: () => undefined })).json()
    ).toEqual({ ip: '203.0.113.99' });

    const cfDisabled = createCloudflareHandler(createIpEchoApp(1), { cloudflare: false });
    expect(
      await (await cfDisabled.fetch(req(), {}, { waitUntil: () => undefined })).json()
    ).toEqual({ ip: '198.51.100.12' });
  });

  it('does not trust cf-connecting-ip when platform is explicitly non-Cloudflare', async () => {
    const req = new Request('http://localhost/', {
      headers: {
        'cf-connecting-ip': '203.0.113.99',
        'x-forwarded-for': '198.51.100.12',
      },
    });

    const vercelCtx = new EdgeContext(req, undefined, 1, undefined, true, 'vercel-edge');
    expect(vercelCtx.ip).toBe('198.51.100.12');

    const netlifyCtx = new EdgeContext(req, undefined, 1, undefined, true, 'netlify-edge');
    expect(netlifyCtx.ip).toBe('198.51.100.12');

    const cfCtx = new EdgeContext(req, undefined, 1, undefined, true, 'cloudflare-workers');
    expect(cfCtx.ip).toBe('203.0.113.99');
  });

  it('fails closed when requirePlatformPeerIp is enabled and peer IP is absent or invalid', async () => {
    const handler = createFetchHandler(createIpEchoApp(1), {
      cloudflare: false,
      requirePlatformPeerIp: true,
    });
    const req = () =>
      new Request('http://localhost/', {
        headers: {
          'cf-connecting-ip': '203.0.113.99',
          'x-forwarded-for': '198.51.100.12',
          'x-real-ip': '192.0.2.5',
        },
      });

    expect(await (await handler(req(), undefined, '')).json()).toEqual({ ip: '' });
    expect(await (await handler(req(), undefined, undefined)).json()).toEqual({ ip: '' });
    expect(await (await handler(req(), undefined, 'fe80::1%eth0')).json()).toEqual({ ip: '' });
    expect(await (await handler(req(), undefined, '203.0.113.42')).json()).toEqual({
      ip: '198.51.100.12',
    });
  });
});
