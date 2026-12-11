import type { StandardSchemaV1 } from '@nextrush/class';

export interface CreateOrderInput {
  readonly sku: string;
  readonly quantity: number;
}

export interface CreateTaskInput {
  readonly title: string;
  readonly priority?: 'low' | 'high';
}

export interface OrderQueryInput {
  readonly minQty?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const CreateOrderSchema: StandardSchemaV1<unknown, CreateOrderInput> = {
  '~standard': {
    version: 1,
    vendor: 'ax-sandbox',
    validate(value: unknown) {
      if (!isRecord(value)) {
        return { issues: [{ message: 'Order payload must be an object' }] };
      }
      const issues: { message: string; path: (string | number)[] }[] = [];
      if (typeof value.sku !== 'string' || value.sku.trim().length < 2) {
        issues.push({ message: 'sku must be a non-empty string (min 2 chars)', path: ['sku'] });
      }
      if (typeof value.quantity !== 'number' || !Number.isInteger(value.quantity) || value.quantity < 1) {
        issues.push({ message: 'quantity must be a positive integer', path: ['quantity'] });
      }
      if (issues.length > 0) return { issues };
      return { value: { sku: (value.sku as string).trim(), quantity: value.quantity as number } };
    },
  },
};

export const CreateTaskSchema: StandardSchemaV1<unknown, CreateTaskInput> = {
  '~standard': {
    version: 1,
    vendor: 'ax-sandbox',
    validate(value: unknown) {
      if (!isRecord(value)) {
        return { issues: [{ message: 'Task payload must be an object' }] };
      }
      const issues: { message: string; path: (string | number)[] }[] = [];
      if (typeof value.title !== 'string' || value.title.trim().length < 3) {
        issues.push({ message: 'title must be at least 3 characters', path: ['title'] });
      }
      if (value.priority !== undefined && value.priority !== 'low' && value.priority !== 'high') {
        issues.push({ message: 'priority must be "low" or "high"', path: ['priority'] });
      }
      if (issues.length > 0) return { issues };
      return {
        value: {
          title: (value.title as string).trim(),
          ...(value.priority !== undefined ? { priority: value.priority as 'low' | 'high' } : {}),
        },
      };
    },
  },
};

export const OrderQuerySchema: StandardSchemaV1<unknown, OrderQueryInput> = {
  '~standard': {
    version: 1,
    vendor: 'ax-sandbox',
    validate(value: unknown) {
      if (!isRecord(value)) return { value: {} };
      if (value.minQty === undefined || value.minQty === '') return { value: {} };
      const parsed = Number(value.minQty);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return { issues: [{ message: 'minQty must be a non-negative number', path: ['minQty'] }] };
      }
      return { value: { minQty: parsed } };
    },
  },
};
