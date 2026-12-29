import { afterEach, describe, expect, it, vi } from 'vitest';
import { DenoContext } from '../context';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Deno FrozenPlain ResponseInit emission', () => {
  it('emits standard JSON/text/HTML/204/304 responses using frozen plain ResponseInit without allocating Headers', async () => {
    const capturedInits: Array<ResponseInit | undefined> = [];
    const OriginalResponse = globalThis.Response;
    const SpyResponse = class extends OriginalResponse {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        capturedInits.push(init);
        super(body, init);
      }
    };
    vi.stubGlobal('Response', SpyResponse);

    try {
      const jsonCtx = new DenoContext(new Request('http://localhost/json'));
      jsonCtx.json({ ok: true });
      const jsonRes = jsonCtx.getResponse();
      expect(jsonRes.status).toBe(200);
      expect(await jsonRes.json()).toEqual({ ok: true });

      const textCtx = new DenoContext(new Request('http://localhost/text'));
      textCtx.send('hello');
      const textRes = textCtx.getResponse();
      expect(textRes.status).toBe(200);
      expect(await textRes.text()).toBe('hello');

      const noContentCtx = new DenoContext(new Request('http://localhost/204'));
      noContentCtx.status = 204;
      noContentCtx.markResponded();
      const noContentRes = noContentCtx.getResponse();
      expect(noContentRes.status).toBe(204);
      expect(await noContentRes.text()).toBe('');

      const notModifiedCtx = new DenoContext(new Request('http://localhost/304'));
      notModifiedCtx.status = 304;
      notModifiedCtx.markResponded();
      const notModifiedRes = notModifiedCtx.getResponse();
      expect(notModifiedRes.status).toBe(304);
      expect(await notModifiedRes.text()).toBe('');

      expect(capturedInits).toHaveLength(4);
      for (const init of capturedInits) {
        expect(init).toBeDefined();
        expect(Object.isFrozen(init)).toBe(true);
        if (init?.headers !== undefined) {
          expect(init.headers).not.toBeInstanceOf(Headers);
          expect(Object.getPrototypeOf(init.headers)).toBe(Object.prototype);
          expect(Object.isFrozen(init.headers)).toBe(true);
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preserves multi-value Set-Cookie headers when emitting responses', () => {
    const ctx = new DenoContext(new Request('http://localhost/cookies'));
    ctx.set('Set-Cookie', 'a=1; HttpOnly');
    ctx.set('Set-Cookie', 'b=2; Secure');
    ctx.json({ cookies: true });

    const res = ctx.getResponse();
    expect(res.headers.getSetCookie()).toEqual(['a=1; HttpOnly', 'b=2; Secure']);
  });
});
