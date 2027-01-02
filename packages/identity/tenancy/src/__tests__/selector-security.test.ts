import { describe, expect, it } from 'vitest';
import { customDomain, customSource, header, pathParam, pathSegment, subdomain } from '../index.js';
import { INVALID_CONFIG, INVALID_ID, fakeReq, hostReq, thrown } from './_helpers.js';

describe('selector security (Day-Zero standalone selectors)', () => {
  it('validates subdomain() config and rejects reserved, nested, or malformed hosts', () => {
    expect(thrown(() => subdomain({ rootDomain: 'localhost' }))).toMatchObject(INVALID_CONFIG);
    expect(thrown(() => subdomain({ rootDomain: 'https://example.com' }))).toMatchObject(INVALID_CONFIG);
    expect(thrown(() => subdomain({ rootDomain: '*.example.com' }))).toMatchObject(INVALID_CONFIG);
    expect(thrown(() => subdomain({ rootDomain: 'example.com', reserved: ['a.b'] }))).toMatchObject(INVALID_CONFIG);

    const sub = subdomain({ rootDomain: 'app.test', reserved: ['api'] });
    expect(sub.select(hostReq('acme.app.test'))).toEqual({ source: 'subdomain', value: 'acme' });
    expect(sub.select(hostReq('www.app.test'))).toBeUndefined();
    expect(sub.select(hostReq('api.app.test'))).toBeUndefined();
    expect(sub.select(hostReq('a.b.app.test'))).toBeUndefined();
    expect(sub.select(hostReq('app.test'))).toBeUndefined();
    expect(sub.select(hostReq('acme.app.test:8443'))).toEqual({ source: 'subdomain', value: 'acme' });
    expect(thrown(() => sub.select(hostReq('bad host.app.test')))).toMatchObject(INVALID_ID);
    expect(thrown(() => sub.select(hostReq('acme.app.test:99999')))).toMatchObject(INVALID_ID);
    expect(thrown(() => sub.select(hostReq('__proto__.app.test')))).toMatchObject(INVALID_ID);

    const nested = subdomain({ rootDomain: 'app.test', allowNestedSubdomains: true });
    expect(nested.select(hostReq('eu.acme.app.test'))).toEqual({ source: 'subdomain', value: 'eu.acme' });

    const trusted = subdomain({ rootDomain: 'app.test', trustProxy: true });
    expect(trusted.select(hostReq('evil.app.test', { 'x-forwarded-host': 'real.app.test' }))).toEqual({
      source: 'subdomain',
      value: 'real',
    });
    expect(sub.select(hostReq('real.app.test', { 'x-forwarded-host': 'evil.app.test' }))).toEqual({
      source: 'subdomain',
      value: 'real',
    });
  });

  it('validates customDomain() and ignores configured platform domains and IP literals', () => {
    const dom = customDomain({ ignoreDomains: ['app.test'] });
    expect(dom.select(hostReq('tenant.example.org'))).toEqual({
      source: 'custom-domain',
      value: 'tenant.example.org',
    });
    expect(dom.select(hostReq('app.test'))).toBeUndefined();
    expect(dom.select(hostReq('sub.app.test'))).toBeUndefined();
    expect(dom.select(hostReq('127.0.0.1'))).toBeUndefined();
    expect(dom.select(hostReq('[2001:db8::1]'))).toBeUndefined();
    expect(thrown(() => dom.select(hostReq('0x7f.0.0.1')))).toMatchObject(INVALID_ID);
  });

  it('validates header() names and rejects invalid characters or traversal', () => {
    expect(thrown(() => header('bad header'))).toMatchObject(INVALID_CONFIG);
    const hdr = header('X-Tenant');
    expect(hdr.select(fakeReq({ headers: { 'x-tenant': 'acme_1' } }))).toEqual({
      source: 'header:x-tenant',
      value: 'acme_1',
    });
    expect(thrown(() => hdr.select(fakeReq({ headers: { 'x-tenant': '..' } })))).toMatchObject(INVALID_ID);
    expect(thrown(() => hdr.select(fakeReq({ headers: { 'x-tenant': 'a/b' } })))).toMatchObject(INVALID_ID);
  });

  it('rejects header() spoofing when forbidWhenCookiePresent matches session cookies', () => {
    const antiSpoof = header('x-school-slug', {
      forbidWhenCookiePresent: ['better-auth.', '__Secure-better-auth.'],
    });

    expect(
      antiSpoof.select(fakeReq({ headers: { 'x-school-slug': 'acme' } })),
    ).toEqual({ source: 'header:x-school-slug', value: 'acme' });

    expect(
      antiSpoof.select(
        fakeReq({ headers: { 'x-school-slug': 'acme', cookie: 'theme=dark; locale=en' } }),
      ),
    ).toEqual({ source: 'header:x-school-slug', value: 'acme' });

    expect(
      antiSpoof.select(fakeReq({ headers: { cookie: 'better-auth.session_token=abc' } })),
    ).toBeUndefined();

    expect(
      thrown(() =>
        antiSpoof.select(
          fakeReq({
            headers: {
              'x-school-slug': 'evil-tenant',
              cookie: 'theme=dark; better-auth.session_token=abc',
            },
          }),
        ),
      ),
    ).toMatchObject({ status: 403, code: 'TENANT_AUTH_MISMATCH' });

    const forbidAnyCookie = header('x-school-slug', { forbidWhenCookiePresent: true });
    expect(
      thrown(() =>
        forbidAnyCookie.select(
          fakeReq({ headers: { 'x-school-slug': 'evil', cookie: 'any=1' } }),
        ),
      ),
    ).toMatchObject({ status: 403, code: 'TENANT_AUTH_MISMATCH' });
  });

  it('validates pathParam() and pathSegment() including encoded case and traversal', () => {
    expect(thrown(() => pathParam('../bad'))).toMatchObject(INVALID_CONFIG);
    expect(thrown(() => pathSegment(-1))).toMatchObject(INVALID_CONFIG);
    expect(thrown(() => pathSegment(0, { prefix: '/a/../b' }))).toMatchObject(INVALID_CONFIG);

    const pp = pathParam('orgId');
    expect(pp.select(fakeReq({ params: { orgId: 'Acme' } }))).toEqual({
      source: 'path:orgId',
      value: 'Acme',
    });
    expect(thrown(() => pp.select(fakeReq({ params: { orgId: '../evil' } })))).toMatchObject(INVALID_ID);

    const seg = pathSegment(0, { prefix: '/api/t' });
    expect(seg.select(fakeReq({ path: '/api/t/Acme/items', originalPath: '/API/T/Acme/items' }))).toEqual({
      source: 'path:/api/t:0',
      value: 'Acme',
    });
    expect(seg.select(fakeReq({ path: '/api/t/%41cme/items' }))).toEqual({
      source: 'path:/api/t:0',
      value: 'Acme',
    });
    expect(thrown(() => seg.select(fakeReq({ path: '/api/t/%2e%2e/items' })))).toMatchObject(INVALID_ID);
  });

  it('validates customSource() names and refuses spoofed source refs', () => {
    expect(thrown(() => customSource('bad name', () => 'a'))).toMatchObject(INVALID_CONFIG);
    const cs = customSource('cookie', () => ({ source: 'other' as 'cookie', value: 'a' }));
    expect(thrown(() => cs.select(fakeReq()))).toMatchObject(INVALID_CONFIG);
  });
});
