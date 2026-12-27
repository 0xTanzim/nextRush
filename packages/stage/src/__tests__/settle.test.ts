import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { settleHandlerReturn } from '../settle.js';
import type { Context } from '@nextrush/types';

class FakeCtx {
  responded = false;
  status = 200;
  jsonCalls: unknown[] = [];
  sendCalls: unknown[] = [];
  setCalls: [string, unknown][] = [];
  adoptResult = false;
  json(value: unknown): void {
    this.jsonCalls.push(value);
    this.responded = true;
  }
  send(value: unknown): void {
    this.sendCalls.push(value);
    this.responded = true;
  }
  set(key: string, value: unknown): void {
    this.setCalls.push([key, value]);
  }
  _adoptWebResponse(_res: Response): boolean {
    return this.adoptResult;
  }
}

function asCtx(fake: FakeCtx): Context {
  return fake as unknown as Context;
}

class ArbitraryThing {
  v: number;
  constructor(v: number) {
    this.v = v;
  }
}

const jsonValues: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(null),
  fc.array(fc.integer(), { maxLength: 8 }),
  fc.record({ a: fc.integer(), b: fc.string({ maxLength: 8 }) }),
  fc.integer().map((v) => new ArbitraryThing(v)),
  fc.integer().map((n) => (() => n) as unknown)
);

const sendValues: fc.Arbitrary<{ value: unknown; expected: unknown }> = fc.oneof(
  fc.string({ maxLength: 16 }).map((s) => ({ value: s as unknown, expected: s as unknown })),
  fc.uint8Array({ minLength: 0, maxLength: 16 }).map((b) => ({ value: b as unknown, expected: b as unknown })),
  fc.integer().map((n) => ({ value: n as unknown, expected: String(n) })),
  fc.boolean().map((b) => ({ value: b as unknown, expected: String(b) })),
  fc.bigInt().map((b) => ({ value: b as unknown, expected: String(b) })),
  fc.constant(Symbol('s')).map((s) => ({ value: s as unknown, expected: String(s) })),
  fc
    .uint8Array({ minLength: 0, maxLength: 8 })
    .map((b) => ({ value: b.buffer as unknown, expected: b.buffer as unknown }))
);

describe('settleHandlerReturn — property oracle', () => {
  it('routes arbitrary JSON-kind values to ctx.json with identity preserved', async () => {
    await fc.assert(
      fc.property(jsonValues, (value) => {
        const fake = new FakeCtx();
        expect(settleHandlerReturn(asCtx(fake), value)).toBeUndefined();
        expect(fake.jsonCalls).toHaveLength(1);
        expect(fake.jsonCalls[0]).toBe(value);
        expect(fake.sendCalls).toEqual([]);
      }),
      { numRuns: 300 }
    );
  });

  it('routes arbitrary send-kind values to ctx.send with the oracle conversion, and is a no-op for undefined/responded', async () => {
    await fc.assert(
      fc.property(sendValues, ({ value, expected }) => {
        const fake = new FakeCtx();
        expect(settleHandlerReturn(asCtx(fake), value)).toBeUndefined();
        expect(fake.sendCalls).toHaveLength(1);
        expect(fake.sendCalls[0]).toBe(expected);
        expect(fake.jsonCalls).toEqual([]);
      }),
      { numRuns: 300 }
    );
    const fresh = new FakeCtx();
    expect(settleHandlerReturn(asCtx(fresh), undefined)).toBeUndefined();
    expect(fresh.jsonCalls).toEqual([]);
    expect(fresh.sendCalls).toEqual([]);

    await fc.assert(
      fc.property(fc.oneof(jsonValues, sendValues.map((s) => s.value), fc.constant(undefined)), (value) => {
        const done = new FakeCtx();
        done.responded = true;
        expect(settleHandlerReturn(asCtx(done), value)).toBeUndefined();
        expect(done.jsonCalls).toEqual([]);
        expect(done.sendCalls).toEqual([]);
      }),
      { numRuns: 200 }
    );
  });

  it('adopts arbitrary Responses: slow-adopt copies status, headers, cookies, and body bytes', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(200, 201, 202, 301, 400, 404, 418, 500),
        fc.string({ maxLength: 24 }),
        fc.boolean(),
        async (status, bodyText, adopt) => {
          const fake = new FakeCtx();
          fake.adoptResult = adopt;
          const res = new Response(bodyText.length === 0 ? null : bodyText, {
            status,
            headers: { 'x-prop': 'yes', 'set-cookie': 'a=1; Path=/' },
          });
          const effective = res.status;
          await settleHandlerReturn(asCtx(fake), res);
          if (adopt) {
            expect(fake.jsonCalls).toEqual([]);
            expect(fake.sendCalls).toEqual([]);
            return;
          }
          expect(fake.status).toBe(effective);
          expect(fake.setCalls).toContainEqual(['x-prop', 'yes']);
          expect(fake.setCalls).toContainEqual(['set-cookie', ['a=1; Path=/']]);
          if (bodyText.length === 0) {
            expect(fake.sendCalls).toEqual([null]);
          } else {
            expect(fake.sendCalls).toHaveLength(1);
            expect(new TextDecoder().decode(fake.sendCalls[0] as Uint8Array)).toBe(bodyText);
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it('sends streams and node-readable lookalikes as-is, routes pipe-only and null-prototype objects to json', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 255 }), (byte) => {
        const fake = new FakeCtx();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([byte]));
            controller.close();
          },
        });
        expect(settleHandlerReturn(asCtx(fake), stream)).toBeUndefined();
        expect(fake.sendCalls[0]).toBe(stream);

        const fake2 = new FakeCtx();
        const nodeReadable = {
          pipe: () => undefined,
          [Symbol.asyncIterator]: async function* () {
            yield new Uint8Array([byte]);
          },
        };
        expect(settleHandlerReturn(asCtx(fake2), nodeReadable)).toBeUndefined();
        expect(fake2.sendCalls[0]).toBe(nodeReadable);
      }),
      { numRuns: 50 }
    );
    const pipeFake = new FakeCtx();
    const pipeOnly = { pipe: () => undefined };
    expect(settleHandlerReturn(asCtx(pipeFake), pipeOnly)).toBeUndefined();
    expect(pipeFake.jsonCalls).toEqual([pipeOnly]);
    expect(pipeFake.sendCalls).toEqual([]);
    const nullFake = new FakeCtx();
    const nullProto: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    nullProto['a'] = 1;
    expect(settleHandlerReturn(asCtx(nullFake), nullProto)).toBeUndefined();
    expect(nullFake.jsonCalls).toEqual([nullProto]);
    expect(nullFake.sendCalls).toEqual([]);
  });
});

describe('slow Response adoption framing and cookies', () => {
  it('drops stale framing headers when buffering an already decoded body', async () => {
    const fake = new FakeCtx();
    const response = new Response('decoded bytes', {
      headers: {
        'content-encoding': 'gzip',
        'content-length': '13',
        'transfer-encoding': 'chunked',
      },
    });

    await settleHandlerReturn(asCtx(fake), response);

    expect(fake.setCalls).not.toContainEqual(['content-encoding', 'gzip']);
    expect(fake.setCalls).not.toContainEqual(['content-length', '13']);
    expect(fake.setCalls).not.toContainEqual(['transfer-encoding', 'chunked']);
  });

  it('preserves every Set-Cookie value when getSetCookie is unavailable', async () => {
    const fake = new FakeCtx();
    const response = new Response('body');
    Object.defineProperty(response, 'headers', {
      value: {
        forEach(callback: (value: string, name: string) => void) {
          callback('a=1; Path=/', 'set-cookie');
          callback('b=2; Path=/', 'set-cookie');
          callback('visible', 'x-visible');
        },
      },
    });

    await settleHandlerReturn(asCtx(fake), response);

    expect(fake.setCalls).toContainEqual(['set-cookie', ['a=1; Path=/', 'b=2; Path=/']]);
    expect(fake.setCalls).toContainEqual(['x-visible', 'visible']);
  });
});
