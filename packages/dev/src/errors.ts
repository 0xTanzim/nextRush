import {
  StructuredError,
  describeThrown as sharedDescribeThrown,
  type StructuredErrorOptions,
} from '@nextrush/errors/structured';

export class DevError extends StructuredError {
  constructor(code: string, message: string, options?: StructuredErrorOptions) {
    super(code, message, options);
    this.name = 'DevError';
  }
}

export { sharedDescribeThrown as describeThrown };
