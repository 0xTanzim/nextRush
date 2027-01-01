import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatJsonText,
  isRoutePillActive,
  materializeRoutePath,
  normalizeSandboxMethod,
  suggestJsonBody,
} from '../ir-request';

describe('IR-driven request builder helpers', () => {
  it('materializes typed and named route params', () => {
    assert.equal(materializeRoutePath('/users/:id<int>'), '/users/42');
    assert.equal(
      materializeRoutePath('/docs/:id<uuid>'),
      '/docs/550e8400-e29b-41d4-a716-446655440000',
    );
    assert.equal(materializeRoutePath('/posts/:slug'), '/posts/hello-nextrush');
    assert.equal(materializeRoutePath('/api/items'), '/api/items');
  });

  it('suggests JSON bodies only for write methods', () => {
    assert.equal(suggestJsonBody('GET', '/api/items'), undefined);
    const itemBody = suggestJsonBody('POST', '/api/items');
    assert.ok(itemBody);
    assert.equal(JSON.parse(itemBody).name, 'Widget');
    const orderBody = suggestJsonBody('PUT', '/api/orders/42');
    assert.ok(orderBody);
    assert.equal(JSON.parse(orderBody).itemId, 42);
  });

  it('matches active route pills against pattern or materialized path', () => {
    const route = { method: 'GET', path: '/users/:id<int>', stageCount: 2 };
    assert.equal(isRoutePillActive(route, 'GET', '/users/42'), true);
    assert.equal(isRoutePillActive(route, 'GET', '/users/:id<int>'), true);
    assert.equal(isRoutePillActive(route, 'POST', '/users/42'), false);
    assert.equal(isRoutePillActive(route, 'GET', '/orders/42'), false);
  });

  it('normalizes HTTP methods and formats valid JSON', () => {
    assert.equal(normalizeSandboxMethod('post'), 'POST');
    assert.equal(normalizeSandboxMethod('UNKNOWN'), 'GET');
    assert.equal(formatJsonText('{"a":1}'), '{\n  "a": 1\n}');
    assert.equal(formatJsonText('not-json'), null);
  });
});
