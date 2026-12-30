import { describe, expect, it } from 'vitest';
import { ResponseState } from '../response-state';
import { finishRecordResponse } from '../web-response';

describe('ResponseState two-slot inline headers', () => {
  it('stores, overwrites, reads, deletes, and shifts two inline headers without losing invariants', () => {
    const state = new ResponseState();
    state.set('X-Request-Id', 'req-1');
    state.set('X-Powered-By', 'nextrush');

    expect(state.extraHeaderCount()).toBe(2);
    expect(state.singleHeaderName).toBe('X-Request-Id');
    expect(state.secondHeaderName).toBe('X-Powered-By');
    expect(state.get('x-request-id')).toBe('req-1');
    expect(state.get('x-powered-by')).toBe('nextrush');
    expect(state.getAll('x-powered-by')).toEqual(['nextrush']);
    expect(state.snapshotHeaders()).toEqual({
      'x-request-id': 'req-1',
      'x-powered-by': 'nextrush',
    });
    expect(state.extraHeaders()).toEqual([
      ['X-Request-Id', 'req-1'],
      ['X-Powered-By', 'nextrush'],
    ]);

    state.set('x-powered-by', 'nextrush-v5');
    expect(state.extraHeaderCount()).toBe(2);
    expect(state.get('X-Powered-By')).toBe('nextrush-v5');

    state.delete('x-request-id');
    expect(state.extraHeaderCount()).toBe(1);
    expect(state.singleHeaderName).toBe('x-powered-by');
    expect(state.secondHeaderName).toBeUndefined();
    expect(state.get('x-request-id')).toBeUndefined();
    expect(state.get('x-powered-by')).toBe('nextrush-v5');

    state.set('Content-Length', '123');
    expect(state.extraHeaderCount()).toBe(2);
    state.setBody('{"ok":true}', 'application/json');
    expect(state.extraHeaderCount()).toBe(1);
    expect(state.get('content-length')).toBeUndefined();
    expect(state.get('x-powered-by')).toBe('nextrush-v5');
  });

  it('promotes cleanly to HeaderList on third header, set-cookie, or __proto__ and builds valid Web Response', () => {
    const state = new ResponseState();
    state.set('X-A', '1');
    state.set('X-B', '2');
    state.setBody('{"ok":true}', 'application/json');
    const res2 = finishRecordResponse('GET', 200, state, undefined);
    expect(res2.headers.get('x-a')).toBe('1');
    expect(res2.headers.get('x-b')).toBe('2');
    expect(res2.headers.get('content-type')).toBe('application/json');

    const promoted = new ResponseState();
    promoted.set('X-A', '1');
    promoted.set('X-B', '2');
    promoted.set('X-C', '3');
    expect(promoted.extraHeaderCount()).toBe(3);
    expect(promoted.singleHeaderName).toBeUndefined();
    expect(promoted.secondHeaderName).toBeUndefined();
    expect(promoted.get('x-a')).toBe('1');
    expect(promoted.get('x-b')).toBe('2');
    expect(promoted.get('x-c')).toBe('3');

    const protoState = new ResponseState();
    protoState.set('X-A', '1');
    protoState.set('__proto__', 'safe');
    expect(protoState.hasMultiHeaders()).toBe(true);
    expect(protoState.get('__proto__')).toBe('safe');
  });

  it('isolates static response init headers across consecutive 1, 2, 5, and multi-value responses', async () => {
    const first = new ResponseState();
    first.set('X-Request-Id', 'req-1');
    first.set('X-Api-Version', 'v1');
    first.setBody('{"step":1}', 'application/json');
    const r1 = finishRecordResponse('GET', 200, first, undefined);
    expect(r1.headers.get('content-type')).toBe('application/json');
    expect(r1.headers.get('x-request-id')).toBe('req-1');
    expect(r1.headers.get('x-api-version')).toBe('v1');
    r1.headers.set('X-Caller-Mutated', 'leaked');

    const second = new ResponseState();
    second.set('X-Only', 'solo');
    second.setBody('{"step":2}', 'application/json');
    const r2 = finishRecordResponse('GET', 200, second, undefined);
    expect(r2.headers.get('content-type')).toBe('application/json');
    expect(r2.headers.get('x-only')).toBe('solo');
    expect(r2.headers.get('x-request-id')).toBeNull();
    expect(r2.headers.get('x-api-version')).toBeNull();
    expect(r2.headers.get('x-caller-mutated')).toBeNull();

    const five = new ResponseState();
    for (let i = 1; i <= 5; i++) five.set(`X-Mw-${String(i)}`, `val-${String(i)}`);
    five.setBody('hello', 'text/plain;charset=UTF-8');
    const r5 = finishRecordResponse('GET', 200, five, undefined);
    expect(r5.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
    for (let i = 1; i <= 5; i++) {
      expect(r5.headers.get(`x-mw-${String(i)}`)).toBe(`val-${String(i)}`);
    }

    const multi = new ResponseState();
    multi.set('Set-Cookie', 'a=1; Path=/');
    multi.set('Set-Cookie', 'b=2; HttpOnly');
    multi.set('X-Trace', 't-1');
    multi.setBody('{"cookies":true}', 'application/json');
    const rm = finishRecordResponse('GET', 200, multi, undefined);
    expect(rm.headers.get('content-type')).toBe('application/json');
    expect(rm.headers.get('x-trace')).toBe('t-1');
    expect(rm.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; HttpOnly']);

    const clean = new ResponseState();
    clean.setBody('{"clean":true}', 'application/json');
    const rc = finishRecordResponse('GET', 200, clean, undefined);
    expect(rc.headers.get('content-type')).toBe('application/json');
    expect(rc.headers.get('x-trace')).toBeNull();
    expect(rc.headers.get('x-only')).toBeNull();
    expect(rc.headers.getSetCookie()).toEqual([]);
    expect(await rc.text()).toBe('{"clean":true}');
  });
});
