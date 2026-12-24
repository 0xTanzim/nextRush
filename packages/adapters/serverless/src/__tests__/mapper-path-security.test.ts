import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { apigwV1, apigwV2, azure, gcf, lambdaFunctionUrl } from '../index';
import { toVercelWebRequest } from '../vercel';

const UNSAFE_PATHS = [
  '@evil.com/x',
  ':8080/x',
  '//evil.com/x',
  '/\\evil.com/x',
  '\\evil.com/x',
  '/foo\\bar',
  '.evil.com/x',
  '-evil.com/x',
  'users/list',
  '',
  '/\t/evil.com',
  '/ok\r\nX-Test: 1',
  '/users?admin=true',
  '/users#fragment',
  'http://evil.com/x',
];

describe('serverless mapper path validation security', () => {
  it('rejects generated malformed API Gateway paths and URL mapper origins', () => {
    const segment = fc.stringMatching(/^[A-Za-z0-9_-]{1,16}$/);
    const malformedApiPath = fc.oneof(
      segment.map((name) => `//${name}.example/${name}`),
      segment.map((name) => `/users\\${name}`),
      fc
        .constantFrom(0x00, 0x09, 0x0a, 0x0d, 0x1f, 0x7f)
        .map((code) => `/users${String.fromCharCode(code)}x`),
      segment.map((name) => `/users?next=${name}`),
      segment.map((name) => `/users#${name}`)
    );
    const malformedUrl = fc.oneof(
      segment.map((name) => `//${name}.example/${name}`),
      segment.map((name) => `/users\\${name}`),
      fc
        .constantFrom(0x00, 0x09, 0x0a, 0x0d, 0x1f, 0x7f)
        .map((code) => `/users${String.fromCharCode(code)}x`),
      segment.map((name) => `/users#${name}`),
      segment.map((name) => `https://user@localhost/${name}`)
    );

    fc.assert(
      fc.property(malformedApiPath, (path) => {
        expect(() => apigwV1.toRequest({ httpMethod: 'GET', path })).toThrowError(
          expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
        );
        const event = { version: '2.0', rawPath: path, requestContext: { http: { method: 'GET' } } };
        expect(() => apigwV2.toRequest(event)).toThrowError(
          expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
        );
        expect(() => lambdaFunctionUrl.toRequest(event)).toThrowError(
          expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
        );
      }),
      { seed: 20261224, numRuns: 100 }
    );
    fc.assert(
      fc.property(malformedUrl, (url) => {
        expect(() => gcf.toRequest({ method: 'GET', path: url })).toThrowError(
          expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
        );
        expect(() => azure.toRequest({ method: 'GET', url })).toThrowError(
          expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
        );
        expect(() => toVercelWebRequest({ method: 'GET', url, headers: {} })).toThrowError(
          expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
        );
      }),
      { seed: 20261224, numRuns: 100 }
    );
    fc.assert(
      fc.property(segment.map((name) => `https://${name}.example/users`), (url) => {
        expect(() => gcf.toRequest({ method: 'GET', path: url })).toThrowError(
          expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
        );
        expect(() => toVercelWebRequest({ method: 'GET', url, headers: {} })).toThrowError(
          expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
        );
      }),
      { seed: 20261224, numRuns: 100 }
    );
  });

  it('apigwV1 rejects non-root, authority-hijacking, backslash, and control-char paths with SERVERLESS_INVALID_EVENT 400', () => {
    for (const path of UNSAFE_PATHS) {
      expect(
        () => apigwV1.toRequest({ httpMethod: 'GET', path }),
        `apigwV1 path=${JSON.stringify(path)}`
      ).toThrowError(
        expect.objectContaining({
          code: 'SERVERLESS_INVALID_EVENT',
          status: 400,
        })
      );
    }
  });

  it('apigwV2 and lambdaFunctionUrl reject non-root, authority-hijacking, backslash, and control-char rawPaths with SERVERLESS_INVALID_EVENT 400', () => {
    for (const rawPath of UNSAFE_PATHS) {
      const event = {
        version: '2.0',
        rawPath,
        requestContext: { http: { method: 'GET' } },
      };
      expect(() => apigwV2.toRequest(event), `apigwV2 rawPath=${JSON.stringify(rawPath)}`).toThrowError(
        expect.objectContaining({
          code: 'SERVERLESS_INVALID_EVENT',
          status: 400,
        })
      );
      expect(
        () => lambdaFunctionUrl.toRequest(event),
        `lambdaFunctionUrl rawPath=${JSON.stringify(rawPath)}`
      ).toThrowError(
        expect.objectContaining({
          code: 'SERVERLESS_INVALID_EVENT',
          status: 400,
        })
      );
    }
  });

  it('keeps valid paths anchored to http://localhost origin and defaults missing paths to /', () => {
    const v1Default = apigwV1.toRequest({ httpMethod: 'GET' });
    expect(v1Default.url).toBe('http://localhost/');

    const v1Path = apigwV1.toRequest({
      httpMethod: 'GET',
      path: '/users/42',
      queryStringParameters: { tab: 'profile' },
    });
    expect(v1Path.url).toBe('http://localhost/users/42?tab=profile');

    const v2Default = apigwV2.toRequest({
      version: '2.0',
      requestContext: { http: { method: 'GET' } },
    });
    expect(v2Default.url).toBe('http://localhost/');

    const v2Path = apigwV2.toRequest({
      version: '2.0',
      rawPath: '/users/42',
      rawQueryString: 'tab=profile',
      requestContext: { http: { method: 'GET' } },
    });
    expect(v2Path.url).toBe('http://localhost/users/42?tab=profile');
  });

  it('rejects unsafe paths and untrusted origins across GCF, Azure, and Vercel mappers', () => {
    for (const path of UNSAFE_PATHS.filter((candidate) => !candidate.includes('?'))) {
      expect(() => gcf.toRequest({ method: 'GET', path }), `gcf path=${JSON.stringify(path)}`).toThrowError(
        expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
      );
      if (!/^https?:\/\//i.test(path)) {
        expect(
          () => azure.toRequest({ method: 'GET', url: path }),
          `azure url=${JSON.stringify(path)}`
        ).toThrowError(expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 }));
      }
      expect(
        () => toVercelWebRequest({ method: 'GET', url: path, headers: {} }),
        `vercel url=${JSON.stringify(path)}`
      ).toThrowError(expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 }));
    }
    expect(gcf.toRequest({ method: 'GET', path: '/items?cursor=one' }).url).toBe(
      'http://localhost/items?cursor=one'
    );
    expect(azure.toRequest({ method: 'GET', url: 'https://my-app.azurewebsites.net/items?cursor=one' }).url).toBe(
      'https://my-app.azurewebsites.net/items?cursor=one'
    );
    expect(toVercelWebRequest({ method: 'GET', url: '/items?cursor=one', headers: {} }).url).toBe(
      'https://localhost/items?cursor=one'
    );
    for (const origin of ['https://user@localhost/items', 'https://my-app.azurewebsites.net//evil']) {
      expect(() => azure.toRequest({ method: 'GET', url: origin })).toThrowError(
        expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
      );
    }
    expect(() => toVercelWebRequest({ method: 'GET', url: 'https://attacker.example/items', headers: {} })).toThrowError(
      expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 })
    );
  });

  it('wraps invalid HTTP methods into SERVERLESS_INVALID_EVENT 400 instead of raw TypeError', () => {
    expect(() => apigwV1.toRequest({ httpMethod: 'BAD METHOD', path: '/ok' })).toThrowError(
      expect.objectContaining({
        code: 'SERVERLESS_INVALID_EVENT',
        status: 400,
      })
    );
    expect(() =>
      apigwV2.toRequest({
        version: '2.0',
        rawPath: '/ok',
        requestContext: { http: { method: 'BAD METHOD' } },
      })
    ).toThrowError(
      expect.objectContaining({
        code: 'SERVERLESS_INVALID_EVENT',
        status: 400,
      })
    );
  });
});
