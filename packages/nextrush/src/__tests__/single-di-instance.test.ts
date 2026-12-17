import { describe, expect, it } from 'vitest';

describe('single DI/reflect-metadata instance across nextrush/class and @nextrush/class', () => {
  it('the DI container factory and token re-exported by nextrush/class match @nextrush/class directly', async () => {
    const viaMeta = await import('../class.js');
    const viaDirect = await import('@nextrush/class');

    expect(viaMeta.createContainer).toBe(viaDirect.createContainer);
    expect(viaMeta.CONTAINER).toBe(viaDirect.CONTAINER);
  });

  it('@nextrush/di resolves to the same module instance whether imported directly or via the meta subpath', async () => {
    const viaMeta = await import('../class.js');
    const diDirect = await import('@nextrush/di');

    expect(viaMeta.createContainer).toBe(diDirect.createContainer);
  });
});
