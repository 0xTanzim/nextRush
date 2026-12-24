import { describe, expect, it } from 'vitest';
import { BadRequestError, toErrorEnvelope } from '../index';

describe('production error envelope redaction', () => {
  it('omits causeChain for plain <500 errors when isProduction is true', () => {
    const cause = new Error('connect ECONNREFUSED 10.0.0.5:5432 user=admin');
    const err = Object.assign(new Error('request failed', { cause }), { status: 400 });

    const prod = toErrorEnvelope(err, { isProduction: true });
    expect(prod.status).toBe(400);
    expect(prod.causeChain).toBeUndefined();
    expect(JSON.stringify(prod)).not.toContain('ECONNREFUSED');
    expect(JSON.stringify(prod)).not.toContain('10.0.0.5');

    const dev = toErrorEnvelope(err, { isProduction: false });
    expect(dev.causeChain?.length).toBeGreaterThan(0);
  });

  it('omits cause and causeChain for exposed NextRushError <500 when isProduction is true', () => {
    const cause = new Error('postgres://admin:secret@10.0.0.5:5432/prod');
    const err = new BadRequestError('Invalid payload', { cause });

    const prod = toErrorEnvelope(err, { isProduction: true });
    expect(prod.status).toBe(400);
    expect(prod.message).toBe('Invalid payload');
    expect((prod as unknown as Record<string, unknown>).cause).toBeUndefined();
    expect(prod.causeChain).toBeUndefined();
    expect(JSON.stringify(prod)).not.toContain('postgres://');

    const dev = toErrorEnvelope(err, { isProduction: false });
    expect((dev as unknown as Record<string, unknown>).cause).toBeDefined();
  });
});
