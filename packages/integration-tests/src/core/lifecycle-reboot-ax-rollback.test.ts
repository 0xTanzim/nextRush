import { buildApplicationModel } from '@nextrush/ax';
import { createApp } from '@nextrush/core';
import { describe, expect, it } from 'vitest';

describe('failed boot AX rollback', () => {
  it('rolls back AX middleware/mount ledgers and destroys already-booted extensions on failed boot', async () => {
    const app = createApp();
    let destroyed = 0;
    app.extend({
      name: 'db',
      setup: ({ app: host }) => {
        host.use(async (_c, next) => next());
      },
      destroy: () => {
        destroyed += 1;
      },
    });
    app.extend({
      name: 'failing',
      setup: () => {
        throw new Error('boot failure');
      },
    });

    await expect(app.ready()).rejects.toThrow('boot failure');
    expect(app.middlewareCount).toBe(0);
    expect(buildApplicationModel(app).middleware).toHaveLength(0);
    expect(destroyed).toBe(1);
  });
});
