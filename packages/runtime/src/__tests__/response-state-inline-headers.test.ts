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
});
