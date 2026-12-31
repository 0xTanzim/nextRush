import { describe, expect, it } from 'vitest';
import { AbstractContextBase, ContextCold } from '../context-base.js';
import { SlimWebContext } from '../web-context-base.js';

class TestContext extends AbstractContextBase {
  _req = { secret: 'raw-request' };
  _resBody = 'internal-body';
  _ipSource = [false, {}];

  constructor() {
    super('GET', '/users/42', 2052, 0);
    this._status = 200;
    this.params = { id: '42' };
    this._next = async () => undefined;
  }

  protected override _createCold(): ContextCold {
    return new ContextCold();
  }
}

class TestWebContext extends SlimWebContext {
  constructor() {
    super(new Request('http://localhost/users/42'), '', 'bun', undefined, undefined, 'GET', '/users/42');
    this.params = { id: '42' };
  }
}

describe('AbstractContextBase.toJSON()', () => {
  it('serializes only public request metadata without leaking internal or adapter-private fields', () => {
    const ctx = new TestContext();
    const parsed = JSON.parse(JSON.stringify(ctx)) as Record<string, unknown>;

    expect(parsed).toEqual({
      method: 'GET',
      path: '/users/42',
      params: { id: '42' },
      status: 200,
    });
    for (const key of Object.keys(parsed)) {
      expect(key.startsWith('_')).toBe(false);
    }
  });

  it('reads the live status getter on SlimWebContext after response headers materialize', () => {
    const ctx = new TestWebContext();
    ctx.set('x-test', '1');
    ctx.status = 404;

    const parsed = JSON.parse(JSON.stringify(ctx)) as Record<string, unknown>;
    expect(parsed).toEqual({
      method: 'GET',
      path: '/users/42',
      params: { id: '42' },
      status: 404,
    });
  });
});
