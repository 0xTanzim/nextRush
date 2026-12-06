import { describe, expect, it } from 'vitest';
import { matchNodeIndexed } from '../matching';
import { createWalkPool } from '../walk-pool';
import { createNode, NodeType, type HandlerEntry } from '../segment-trie';
import { compileExecutor } from '../segment-trie';

const noop = async (): Promise<void> => {};

describe('walk pool — fails closed when undersized (defense-in-depth)', () => {
  it('a static-descent pool undersized by one frame misses cleanly instead of writing past the array', () => {
    const root = createNode('');
    const a = createNode('a');
    root.children.set('a', a);
    const executor = compileExecutor(noop, []);
    const entry: HandlerEntry = { handler: noop, middleware: [], executor };
    a.handlers.set('GET', entry);

    const undersizedPool = createWalkPool(0);
    const bindNames: string[] = [];
    const bindValues: string[] = [];

    const result = matchNodeIndexed(root, '/a', 1, bindNames, bindValues, 'GET', true, undefined, undersizedPool);
    expect(result).toBeNull();
  });

  it('a param-descent pool undersized by one frame misses cleanly and leaves no dangling bind', () => {
    const root = createNode('');
    const idNode = createNode(':id', NodeType.PARAM);
    idNode.paramName = 'id';
    root.paramChild = idNode;
    const executor = compileExecutor(noop, []);
    idNode.handlers.set('GET', { handler: noop, middleware: [], executor });

    const undersizedPool = createWalkPool(0);
    const bindNames: string[] = [];
    const bindValues: string[] = [];

    const result = matchNodeIndexed(root, '/42', 1, bindNames, bindValues, 'GET', true, undefined, undersizedPool);
    expect(result).toBeNull();
    expect(bindNames).toEqual([]);
    expect(bindValues).toEqual([]);
  });
});
