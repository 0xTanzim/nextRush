import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { REDACTED_VALUE, createRedactor } from '../index';
import { scrubSecretString } from '../core/redactor';
import { createTracedFetch } from '../core/endpoints';
import { createTelemetry } from '../core/telemetry';

const HEX32 = 'a3f19c47d2e85b06f4c1d9e23a7b8f01';

const BENIGN_URLS = [
  'https://api.example.com/v1/users',
  'https://api.example.com/v1/orders/42',
  'https://api.example.com/health',
  'https://api.example.com/api/v2/search?q=shoes',
];

function makeTelemetry(): {
  readonly telemetry: ReturnType<typeof createTelemetry>;
  readonly exported: Record<string, unknown>[];
} {
  const exported: Record<string, unknown>[] = [];
  const telemetry = createTelemetry({
    serviceName: 'redactor-test',
    sinks: [
      {
        onSpan: (span: { readonly attributes?: Record<string, unknown> }) => {
          if (span.attributes) exported.push(span.attributes);
        },
      },
    ],
  });
  return { telemetry, exported };
}

function firedFetch(): typeof fetch {
  return () => Promise.resolve(new Response('ok', { status: 200 }));
}

describe('opaque credential scrubbing', () => {
  it('redacts a 32-char lowercase hex credential under a non-sensitive attribute key', () => {
    const r = createRedactor();
    expect(r.redactAttributeValue('http.request.header.x-custom', HEX32)).toBe(REDACTED_VALUE);
    expect(r.redactAttributeValue('custom.digest', HEX32)).toBe(REDACTED_VALUE);
  });

  it('redacts a short (7-char) opaque credential under a non-sensitive attribute key', () => {
    const r = createRedactor();
    expect(r.redactAttributeValue('note', 'tok3n12')).toBe(REDACTED_VALUE);
    expect(r.redactAttributeValue('note', 'Bearer abc')).toBe(`Bearer ${REDACTED_VALUE}`);
  });

  it('redacts an opaque credential carried in an auth-intent header name', () => {
    const r = createRedactor();
    expect(r.redactHeader('x-custom-auth', HEX32)).toBe(REDACTED_VALUE);
    expect(r.redactHeader('x-session-id', 'abc123def456')).toBe(REDACTED_VALUE);
    expect(r.redactHeaders({ 'x-api-auth': HEX32 })['x-api-auth']).toBe(REDACTED_VALUE);
  });

  it('redacts opaque credential values whose shape masks no separator', () => {
    expect(scrubSecretString(HEX32)).toBe(REDACTED_VALUE);
    expect(scrubSecretString('MZXW6YTBOI======')).toBe(REDACTED_VALUE);
  });

  it('redacts opaque credentials containing uppercase A, hyphen, or underscore', () => {
    expect(scrubSecretString('DEADBEEF0123456789ABCDEF01234567')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('JBSWY3DPEHPK3PXA')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('aB3-cD4_eF5gH6iJ7kL8')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('9f86d081-884c-7d65-9a2f-eaa0c55ad015')).toBe(REDACTED_VALUE);
  });

  it('runs custom redactAttribute hook even on allow-listed keys', () => {
    const seen: string[] = [];
    const r = createRedactor({
      redactAttribute: (key, value) => {
        seen.push(key);
        return key === 'enduser.id' ? 'hashed-user' : value;
      },
    });
    expect(r.redactAttributeValue('enduser.id', 'alice')).toBe('hashed-user');
    expect(r.redactAttributeValue('trace_id', '4bf92f3577b34da6a3ce929d0e0e4736')).toBe(
      '4bf92f3577b34da6a3ce929d0e0e4736'
    );
    expect(seen).toEqual(['enduser.id', 'trace_id']);
  });

  it('still scrubs recognised secrets on allow-listed keys and custom hook outputs', () => {
    const r = createRedactor({
      redactAttribute: (_key, value) => value,
    });
    expect(r.redactAttributeValue('enduser.id', 'sk_live_abcdef1234567890')).toBe(REDACTED_VALUE);
    expect(
      r.redactAttributeValue('enduser.id', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')
    ).toBe(REDACTED_VALUE);
    expect(r.redactAttributeValue('http.route', 'https://user:s3cretpass@api.example.com/x')).toBe(
      `https://${REDACTED_VALUE}@api.example.com/x`
    );
    expect(r.redactAttributeValue('custom.token.name', 'tok3n12')).toBe(REDACTED_VALUE);
    expect(r.redactAttributeValue('auth.key.model', 'tok3n12')).toBe(REDACTED_VALUE);
  });
});

describe('URL userinfo and path credential scrubbing', () => {
  it('redacts URL userinfo credentials', () => {
    const r = createRedactor();
    expect(r.redactUrl('https://user:s3cretpass@api.example.com/v1/users')).not.toContain(
      's3cretpass'
    );
    expect(r.redactUrl('https://user:s3cretpass@api.example.com/v1/users')).toContain(
      'api.example.com'
    );
  });

  it('redacts a token in a URL path segment', () => {
    const r = createRedactor();
    expect(r.redactUrl(`https://api.example.com/reset/${HEX32}`)).not.toContain(HEX32);
    expect(r.redactUrl('https://api.example.com/verify/sk_live_abcdef123456')).not.toContain(
      'sk_live_abcdef123456'
    );
  });

  it('redacts a secret-looking key segment in a URL path', () => {
    const r = createRedactor();
    expect(r.redactUrl(`https://api.example.com/account/${HEX32}/profile`)).not.toContain(HEX32);
  });

  it('keeps ordinary URL paths intact', () => {
    const r = createRedactor();
    for (const url of BENIGN_URLS) {
      expect(r.redactUrl(url)).toBe(url.replace(/\?.*$/, ''));
    }
    expect(r.redactUrl('https://api.example.com/v1/users?token=abc')).toBe(
      'https://api.example.com/v1/users'
    );
  });

  it('redacts path-borne credentials in exported url.full', async () => {
    const { telemetry, exported } = makeTelemetry();
    const traced = createTracedFetch(firedFetch(), { telemetry });
    await traced(`https://api.example.com/reset/${HEX32}`);
    const urls = exported
      .map((a) => a['url.full'])
      .filter((v): v is string => typeof v === 'string');
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.some((u) => u.includes(HEX32))).toBe(false);
  });

  it('strips bare-token userinfo in exported url.full', async () => {
    const { telemetry, exported } = makeTelemetry();
    const traced = createTracedFetch(firedFetch(), { telemetry });
    await traced('https://mytoken@api.example.com/v1/users');
    const urls = exported
      .map((a) => a['url.full'])
      .filter((v): v is string => typeof v === 'string');
    expect(urls).toContain('https://api.example.com/v1/users');
    expect(urls.some((u) => u.includes('mytoken'))).toBe(false);
  });

  it('keeps ordinary url.full values intact', async () => {
    const { telemetry, exported } = makeTelemetry();
    const traced = createTracedFetch(firedFetch(), { telemetry });
    await traced('https://api.example.com/v1/users/42');
    const urls = exported
      .map((a) => a['url.full'])
      .filter((v): v is string => typeof v === 'string');
    expect(urls).toContain('https://api.example.com/v1/users/42');
  });
});

describe('benign value pass-through controls', () => {
  it('leaves prose and ordinary non-secret values unchanged', () => {
    const r = createRedactor();
    expect(scrubSecretString('user logged in successfully')).toBe('user logged in successfully');
    expect(scrubSecretString('application/json')).toBe('application/json');
    expect(r.redactAttributeValue('http.request.method', 'GET')).toBe('GET');
    expect(r.redactAttributeValue('error.type', 'TypeError')).toBe('TypeError');
    expect(r.redactAttributeValue('service.name', 'checkout-api')).toBe('checkout-api');
    expect(r.redactAttributeValue('nextrush.tenant.tier', 'pro')).toBe('pro');
    expect(r.redactHeader('content-type', 'application/json')).toBe('application/json');
    expect(r.redactHeader('x-request-id', 'req-1')).toBe('req-1');
    expect(r.redactAttributeValue('code.namespace', 'OrdersController')).toBe('OrdersController');
    expect(r.redactAttributeValue('user.id', 'usr12345')).toBe('usr12345');
    expect(r.redactAttributeValue('nextrush.tenant.id', 'tenant42')).toBe('tenant42');
    expect(r.redactAttributeValue('release.tag', 'v2alpha1')).toBe('v2alpha1');
    expect(r.redactUrl('https://api.example.com/orders/order123456')).toBe(
      'https://api.example.com/orders/order123456'
    );
    expect(r.redactUrl('https://api.example.com/users/user12345')).toBe(
      'https://api.example.com/users/user12345'
    );
  });

  it('keeps a strong positive control: recognised secret shapes still redact', () => {
    const r = createRedactor();
    expect(r.redactAttributeValue('note', 'sk_live_abcdef1234567890')).toBe(REDACTED_VALUE);
    expect(r.redactAttributeValue('note', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')).toBe(
      REDACTED_VALUE
    );
    expect(r.redactHeader('authorization', 'Bearer abcdefgh')).toBe(REDACTED_VALUE);
  });
});

describe('opaque credential scrubbing properties', () => {
  it('never emits an opaque hex credential (lower, upper, or mixed case) verbatim', async () => {
    await fc.assert(
      fc.property(fc.stringMatching(/^[0-9a-fA-F]{16,64}$/), (credential) => {
        const out = scrubSecretString(credential);
        return out === REDACTED_VALUE;
      }),
      { numRuns: 200 }
    );
  });

  it('never emits a base64url or base32 opaque token containing A, -, or _ verbatim', async () => {
    const simpleSlugRe = /^(?:[a-z]{2,}|[A-Z][a-z]+)[_-]?[0-9]{1,8}$/;
    await fc.assert(
      fc.property(
        fc
          .stringMatching(/^[A-Za-z0-9_-]{16,40}$/)
          .filter(
            (s) =>
              /[0-9]/.test(s) &&
              /[A-Za-z]/.test(s) &&
              /[-_A]/.test(s) &&
              !simpleSlugRe.test(s)
          ),
        (token) => {
          return scrubSecretString(token) === REDACTED_VALUE;
        }
      ),
      { numRuns: 200 }
    );
  });

  it('never emits a credential-shaped path segment verbatim in redactUrl', async () => {
    const r = createRedactor();
    const simpleSlugRe = /^(?:[a-z]{2,}|[A-Z][a-z]+)[_-]?[0-9]{1,8}$/;
    await fc.assert(
      fc.property(
        fc
          .stringMatching(/^[A-Za-z0-9_-]{20,40}$/)
          .filter((s) => /[0-9]/.test(s) && /[A-Za-z]/.test(s) && !simpleSlugRe.test(s)),
        (segment) => {
          const out = r.redactUrl(`https://api.example.com/reset/${segment}`);
          return !out.includes(segment);
        }
      ),
      { numRuns: 200 }
    );
  });

  it('handles adversarial equals-padded inputs in linear time without ReDoS', () => {
    const adversarial = `${'='.repeat(40_000)}x=`;
    const started = performance.now();
    const out = scrubSecretString(adversarial);
    const elapsedMs = performance.now() - started;
    expect(out).toBe(adversarial);
    expect(elapsedMs).toBeLessThan(200);
  });

  it('redacts percent-encoded opaque and known-prefix credentials in URL path segments', () => {
    const r = createRedactor();
    const encodedHex = `%61${HEX32.slice(1)}`;
    expect(r.redactUrl(`https://api.example.com/reset/${encodedHex}`)).toBe(
      `https://api.example.com/reset/${REDACTED_VALUE}`
    );
    expect(r.redactUrl('https://api.example.com/keys/sk%5Flive%5F1234567890abcdef')).toBe(
      `https://api.example.com/keys/${REDACTED_VALUE}`
    );
    expect(r.redactUrl('https://api.example.com/items/bad%ZZ')).toBe(
      'https://api.example.com/items/bad%ZZ'
    );
  });

  it('redacts percent-encoded prefixed secrets in URL path segments, not only fully opaque ones', () => {
    const r = createRedactor();
    expect(r.redactUrl('https://api.example.com/reset/Bearer%20abc123')).toBe(
      `https://api.example.com/reset/${REDACTED_VALUE}`
    );
    expect(r.redactUrl('https://api.example.com/reset/Basic%20dXNlcjpwYXNz')).toBe(
      `https://api.example.com/reset/${REDACTED_VALUE}`
    );
    expect(r.redactUrl('https://api.example.com/reset/token%3Dsk_live_abcdef123456')).toBe(
      `https://api.example.com/reset/${REDACTED_VALUE}`
    );
    expect(r.redactUrl('https://api.example.com/greet/hello%20world')).toBe(
      'https://api.example.com/greet/hello%20world'
    );
  });

  it('applies the header deny-list and opaque allowlist to the complete header name', () => {
    const r = createRedactor();
    const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    expect(r.redactAttributeValue('http.request.header.x-custom.traceparent', HEX32)).toBe(
      REDACTED_VALUE
    );
    expect(r.redactAttributeValue('http.response.header.x-custom.traceparent', HEX32)).toBe(
      REDACTED_VALUE
    );
    expect(r.redactAttributeValue('http.request.header.x-custom.authorization', 'Bearer abc')).toBe(
      REDACTED_VALUE
    );
    expect(r.redactAttributeValue('http.request.header.traceparent', traceparent)).toBe(traceparent);
    expect(r.redactAttributeValue('http.response.header.traceparent', traceparent)).toBe(traceparent);
  });

  it('redacts username-only known-secret URL userinfo while keeping benign usernames', () => {
    const r = createRedactor();
    expect(r.redactUrl('https://sk_live_abcdefghijklmnop@api.example.com/v1')).toBe(
      `https://${REDACTED_VALUE}@api.example.com/v1`
    );
    expect(r.redactUrl('https://eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig@api.example.com/v1')).toBe(
      `https://${REDACTED_VALUE}@api.example.com/v1`
    );
    expect(r.redactUrl('https://AKIAIOSFODNN7EXAMPLE@api.example.com/v1')).toBe(
      `https://${REDACTED_VALUE}@api.example.com/v1`
    );
    expect(r.redactUrl('https://alice@api.example.com/v1')).toBe('https://alice@api.example.com/v1');
  });

  it('preserves opaque IDs in allow-listed headers while still scrubbing known secrets', () => {
    const r = createRedactor();
    expect(r.redactHeader('x-request-id', HEX32)).toBe(HEX32);
    expect(r.redactHeaders({ 'x-request-id': HEX32 })['x-request-id']).toBe(HEX32);
    expect(r.redactAttributeValue('http.request.header.x-request-id', HEX32)).toBe(HEX32);
    expect(
      r.redactAttributeValue(
        'http.request.header.traceparent',
        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
      )
    ).toBe('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
    expect(r.redactHeader('x-request-id', 'sk_live_1234567890abcdef')).toBe(REDACTED_VALUE);
    expect(
      r.redactAttributeValue('http.request.header.x-request-id', 'sk_live_1234567890abcdef')
    ).toBe(REDACTED_VALUE);
  });

  it('preserves ISO date and release-date slugs under non-sensitive attribute keys', () => {
    const r = createRedactor();
    expect(r.redactAttributeValue('deployment.release', 'release-2024-03-01')).toBe(
      'release-2024-03-01'
    );
    expect(r.redactAttributeValue('build.date', '2026-12-18')).toBe('2026-12-18');
    expect(r.redactAttributeValue('build.tag', 'v2-2026-12-18')).toBe('v2-2026-12-18');
  });

  it('still redacts opaque tokens ending in date-shaped suffixes and invalid calendar dates', () => {
    const r = createRedactor();
    expect(r.redactAttributeValue('custom.attr', 'Ab9xK2mP7qR4sT8v-2024-03-01')).toBe(
      REDACTED_VALUE
    );
    expect(r.redactAttributeValue('custom.attr', 'tok1a2b3c4d5e-2024-03-01')).toBe(
      REDACTED_VALUE
    );
    expect(r.redactAttributeValue('custom.attr', 'release-9999-99-99')).toBe(REDACTED_VALUE);
    expect(r.redactAttributeValue('custom.attr', 'release-2024-13-01')).toBe(REDACTED_VALUE);
    expect(r.redactAttributeValue('custom.attr', 'release-2024-02-32')).toBe(REDACTED_VALUE);
  });

  it('preserves benign prefix+number REST IDs in URL paths', async () => {
    const r = createRedactor();
    await fc.assert(
      fc.property(
        fc.tuple(
          fc.constantFrom('order', 'user', 'tenant', 'invoice', 'item'),
          fc.integer({ min: 1, max: 9999999 })
        ),
        ([prefix, num]) => {
          const url = `https://api.example.com/${prefix}s/${prefix}${num}`;
          return r.redactUrl(url) === url;
        }
      ),
      { numRuns: 100 }
    );
  });

  it('does not apply generic attribute-suffix exemptions to captured request or response headers', () => {
    const r = createRedactor();
    expect(r.redactAttributeValue('http.request.header.x-custom.name', HEX32)).toBe(REDACTED_VALUE);
    expect(r.redactAttributeValue('http.response.header.x-custom.id', HEX32)).toBe(REDACTED_VALUE);
    expect(r.redactAttributeValue('service.name', HEX32)).toBe(HEX32);

    const withHook = createRedactor({
      redactAttribute: (_k, v) => v as string,
    });
    expect(withHook.redactAttributeValue('http.request.header.x-custom.name', HEX32)).toBe(
      REDACTED_VALUE
    );
    expect(withHook.redactAttributeValue('http.request.header.traceparent', HEX32)).toBe(HEX32);
  });

  it('scrubs dot-delimited opaque tokens while preserving benign dotted identifiers', () => {
    expect(scrubSecretString(`id.${HEX32}`)).toBe(REDACTED_VALUE);
    expect(scrubSecretString('usr_1.tok3n12')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('pk_123.aB3cD4eF5gH6iJ7k')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('foo.bar.aB3-cD4_eF5gH6iJ7kL8')).toBe(REDACTED_VALUE);

    expect(scrubSecretString('api.example.com')).toBe('api.example.com');
    expect(scrubSecretString('1.2.3')).toBe('1.2.3');
    expect(scrubSecretString('1.2.3-rc.1')).toBe('1.2.3-rc.1');
    expect(scrubSecretString('v1.2.3')).toBe('v1.2.3');
    expect(scrubSecretString('server1.prod.internal')).toBe('server1.prod.internal');
    expect(scrubSecretString('orders.controller.ts')).toBe('orders.controller.ts');
    expect(scrubSecretString('release-2024-03-01.tar.gz')).toBe('release-2024-03-01.tar.gz');
  });

  it('scrubs query-string secrets when captureQueryString is true while preserving non-sensitive params and fragments', () => {
    const r = createRedactor({ captureQueryString: true });

    expect(
      r.redactUrl('https://api.example.com/v1/users?token=supersecret&page=2&sort=asc#results')
    ).toBe(`https://api.example.com/v1/users?token=${REDACTED_VALUE}&page=2&sort=asc#results`);

    expect(
      r.redactUrl('https://api.example.com/v1/items?api_key=abc&access_token=xyz&q=shoes')
    ).toBe(`https://api.example.com/v1/items?api_key=${REDACTED_VALUE}&access_token=${REDACTED_VALUE}&q=shoes`);

    expect(
      r.redactUrl(`https://api.example.com/callback?data=${HEX32}&state=ok`)
    ).toBe(`https://api.example.com/callback?data=${REDACTED_VALUE}&state=ok`);

    expect(
      r.redactUrl('https://api.example.com/callback?data=sk_live_abcdef123456&lang=en-US')
    ).toBe(`https://api.example.com/callback?data=${REDACTED_VALUE}&lang=en-US`);

    expect(
      r.redactUrl(`https://api.example.com/callback?t=id.${HEX32}&page=1`)
    ).toBe(`https://api.example.com/callback?t=${REDACTED_VALUE}&page=1`);

    expect(
      r.redactUrl('/v1/users?password=pw123&filter=active#top')
    ).toBe(`/v1/users?password=${REDACTED_VALUE}&filter=active#top`);

    expect(
      r.redactUrl('https://api.example.com/v1/users?data=Bearer%20secret123&q=shoes')
    ).toBe(`https://api.example.com/v1/users?data=${REDACTED_VALUE}&q=shoes`);

    expect(
      r.redactUrl(`https://api.example.com/v1/users?${HEX32}#section`)
    ).toBe(`https://api.example.com/v1/users?${REDACTED_VALUE}#section`);

    expect(
      r.redactUrl('https://api.example.com/v1/search?q=shoes&page=2&debug#list')
    ).toBe('https://api.example.com/v1/search?q=shoes&page=2&debug#list');
  });
});
