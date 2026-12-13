import { describe, expect, it } from 'vitest';
import { settleHandlerReturn } from '../settle';
import type { Context } from '../context';

class FakeCtx {
  responded = false;
  status = 200;
  jsonCalls: unknown[] = [];
  sendCalls: unknown[] = [];
  setCalls: Array<[string, unknown]> = [];
  adoptResult: boolean | undefined = undefined;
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
    return this.adoptResult === true;
  }
}

function asCtx(fake: FakeCtx): Context {
  return fake as unknown as Context;
}

describe('settleHandlerReturn', () => {
  it('is a no-op for undefined values and already-responded contexts', () => {
    const fake = new FakeCtx();
    settleHandlerReturn(asCtx(fake), undefined);
    expect(fake.jsonCalls).toEqual([]);
    expect(fake.sendCalls).toEqual([]);

    fake.responded = true;
    settleHandlerReturn(asCtx(fake), { a: 1 });
    expect(fake.jsonCalls).toEqual([]);
  });

  it('answers null as JSON null', () => {
    const fake = new FakeCtx();
    settleHandlerReturn(asCtx(fake), null);
    expect(fake.jsonCalls).toEqual([null]);
  });

  it('answers plain objects and arrays as JSON with the same reference', () => {
    const fake = new FakeCtx();
    const obj = { a: 1 };
    settleHandlerReturn(asCtx(fake), obj);
    expect(fake.jsonCalls[0]).toBe(obj);

    const fake2 = new FakeCtx();
    const arr = [1, 2];
    settleHandlerReturn(asCtx(fake2), arr);
    expect(fake2.jsonCalls[0]).toBe(arr);
  });

  it('answers class instances and pipe-bearing objects as JSON', () => {
    class Thing {
      x = 1;
    }
    const fake = new FakeCtx();
    const thing = new Thing();
    settleHandlerReturn(asCtx(fake), thing);
    expect(fake.jsonCalls[0]).toBe(thing);

    const fake2 = new FakeCtx();
    const pipeable = { pipe: () => undefined };
    settleHandlerReturn(asCtx(fake2), pipeable);
    expect(fake2.jsonCalls[0]).toBe(pipeable);
  });

  it('adopts responses through _adoptWebResponse when available', () => {
    const fake = new FakeCtx();
    fake.adoptResult = true;
    const res = new Response('hello', { status: 201 });
    settleHandlerReturn(asCtx(fake), res);
    expect(fake.jsonCalls).toEqual([]);
    expect(fake.sendCalls).toEqual([]);
  });

  it('copies status, headers, cookies, and body for slow-adopt responses', async () => {
    const fake = new FakeCtx();
    const res = new Response('hello', {
      status: 202,
      headers: { 'x-a': '1', 'set-cookie': 'a=1; Path=/' },
    });
    await settleHandlerReturn(asCtx(fake), res);
    expect(fake.status).toBe(202);
    expect(fake.setCalls).toContainEqual(['x-a', '1']);
    expect(fake.setCalls).toContainEqual(['set-cookie', ['a=1; Path=/']]);
    expect(fake.sendCalls).toHaveLength(1);
    expect(new TextDecoder().decode(fake.sendCalls[0] as Uint8Array)).toBe('hello');
  });

  it('sends null for bodyless adopted responses', () => {
    const fake = new FakeCtx();
    const res = new Response(null, { status: 204 });
    settleHandlerReturn(asCtx(fake), res);
    expect(fake.status).toBe(204);
    expect(fake.sendCalls).toEqual([null]);
  });

  it('sends binary, array buffers, streams, and node readables as-is', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const fake = new FakeCtx();
    settleHandlerReturn(asCtx(fake), bytes);
    expect(fake.sendCalls[0]).toBe(bytes);

    const fake2 = new FakeCtx();
    const buf = new ArrayBuffer(4);
    settleHandlerReturn(asCtx(fake2), buf);
    expect(fake2.sendCalls[0]).toBe(buf);

    const fake3 = new FakeCtx();
    const stream = new ReadableStream({ start() {} });
    settleHandlerReturn(asCtx(fake3), stream);
    expect(fake3.sendCalls[0]).toBe(stream);

    const fake4 = new FakeCtx();
    const nodeReadable = {
      pipe: () => undefined,
      [Symbol.asyncIterator]: async function* () {
        yield new Uint8Array([9]);
      },
    };
    settleHandlerReturn(asCtx(fake4), nodeReadable);
    expect(fake4.sendCalls[0]).toBe(nodeReadable);
  });

  it('sends strings directly and primitives via String conversion', () => {
    const fake = new FakeCtx();
    settleHandlerReturn(asCtx(fake), 'text');
    expect(fake.sendCalls).toEqual(['text']);

    for (const [value, expected] of [
      [42, '42'],
      [true, 'true'],
      [10n, '10'],
      [Symbol('s'), 'Symbol(s)'],
    ] as const) {
      const fresh = new FakeCtx();
      settleHandlerReturn(asCtx(fresh), value);
      expect(fresh.sendCalls).toEqual([expected]);
    }
  });

  it('answers functions as JSON fallthrough', () => {
    const fake = new FakeCtx();
    const fn = () => 1;
    settleHandlerReturn(asCtx(fake), fn);
    expect(fake.jsonCalls[0]).toBe(fn);
  });
});
