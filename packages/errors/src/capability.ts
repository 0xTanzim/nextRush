import { NextRushError } from './base';

export class CapabilityNotInitializedError extends NextRushError {
  readonly capability: string;

  constructor(capability: string, instructions: string) {
    const upper = capability
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[^a-z0-9]+/gi, '_')
      .toUpperCase();
    super(
      `${capability} capability is not initialized.\n\n` +
        'You called an operation on this capability, but its middleware has not run for ' +
        'this request. Possible causes:\n' +
        `  1. The ${capability} middleware was not registered.\n` +
        '  2. The middleware was registered after this route.\n' +
        '  3. The middleware is conditionally skipped for this request.\n\n' +
        'Fix:\n' +
        `${instructions}\n\n` +
        `Docs: https://nextrush.dev/docs/reference/${capability}`,
      { status: 500, code: `${upper}_NOT_INITIALIZED`, expose: false }
    );
    this.capability = capability;
  }
}
