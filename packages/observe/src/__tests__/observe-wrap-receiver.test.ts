import { describe, expect, it } from 'vitest';

import { observe, wrap } from '../index';

describe('observe wrap preserves original receiver', () => {
  it('mutates the original plain-object state and keeps prototype methods', async () => {
    const handle = observe({ service: 'wrap-receiver', endpoints: false, sample: 1 });

    const obj = {
      n: 0,
      inc() {
        this.n += 1;
        return this.n;
      },
    };
    const wrappedObj = handle.wrap('obj', obj);
    expect(wrappedObj.inc()).toBe(1);
    expect(obj.n).toBe(1);
    expect(wrappedObj.n).toBe(1);

    class Repo {
      #count = 0;
      inc(): number {
        this.#count += 1;
        return this.#count;
      }
      get count(): number {
        return this.#count;
      }
    }
    const repo = new Repo();
    const wrappedRepo = handle.wrap('repo', repo as unknown as Record<string, unknown>) as unknown as Repo;
    expect(typeof wrappedRepo.inc).toBe('function');
    expect(wrappedRepo.inc()).toBe(1);
    expect(repo.count).toBe(1);
    expect(wrappedRepo.count).toBe(1);

    await handle.shutdown();
  });

  it('ambient wrap() twin matches handle.wrap() receiver semantics', async () => {
    const handle = observe({ service: 'wrap-ambient', endpoints: false, sample: 1 });
    const obj = {
      n: 0,
      inc() {
        this.n += 1;
        return this.n;
      },
    };
    const wrapped = wrap('obj', obj);
    expect(wrapped.inc()).toBe(1);
    expect(obj.n).toBe(1);
    await handle.shutdown();
  });
});
