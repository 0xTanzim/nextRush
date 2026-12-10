import { NextRushError, type Context } from 'nextrush';
import {
  Module,
  Service,
  defineController,
  validated,
  type ExceptionFilter,
  type GuardFn,
  type InterceptorFn,
} from 'nextrush/class';
import { CreateOrderSchema, OrderQuerySchema, type CreateOrderInput, type OrderQueryInput } from '../schemas.js';
import { AuditModule, AuditStore, RequestCorrelation } from './audit.module.js';

export interface OrderRecord {
  readonly id: string;
  readonly sku: string;
  readonly quantity: number;
  readonly correlationId: string;
}

export class OrderDomainError extends NextRushError {
  constructor(
    code: string,
    message: string,
    status = 404,
  ) {
    super(message, { code, status, expose: true });
    this.name = 'OrderDomainError';
  }
}

export class OrdersRepository {
  private readonly items = new Map<string, OrderRecord>([
    ['ord-1', { id: 'ord-1', sku: 'WIDGET-A', quantity: 2, correlationId: 'seed' }],
    ['ord-2', { id: 'ord-2', sku: 'GADGET-B', quantity: 5, correlationId: 'seed' }],
  ]);
  private nextId = 3;

  list(minQty?: number): OrderRecord[] {
    const all = [...this.items.values()];
    return minQty === undefined ? all : all.filter((o) => o.quantity >= minQty);
  }

  findById(id: string): OrderRecord | undefined {
    return this.items.get(id);
  }

  create(input: CreateOrderInput, correlationId: string): OrderRecord {
    const id = `ord-${String(this.nextId++)}`;
    const record: OrderRecord = { id, sku: input.sku, quantity: input.quantity, correlationId };
    this.items.set(id, record);
    return record;
  }
}
Service()(OrdersRepository);

export class OrdersService {
  static inject = [OrdersRepository, AuditStore, RequestCorrelation] as const;

  constructor(
    private readonly repo: OrdersRepository,
    private readonly audit: AuditStore,
    private readonly correlation: RequestCorrelation,
  ) {}

  async listOrders(minQty?: number, delayMs?: number): Promise<{ readonly correlationId: string; readonly orders: OrderRecord[] }> {
    this.correlation.tag(`list:${String(minQty ?? 'all')}`);
    if (delayMs !== undefined && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    this.audit.record({
      action: 'orders.list',
      detail: `minQty=${String(minQty ?? 0)}`,
      correlationId: this.correlation.id,
    });
    return {
      correlationId: this.correlation.id,
      orders: this.repo.list(minQty),
    };
  }

  getOrder(id: string): OrderRecord {
    const found = this.repo.findById(id);
    if (!found) {
      throw new OrderDomainError('ORDER_NOT_FOUND', `Order "${id}" does not exist`, 404);
    }
    return found;
  }

  createOrder(input: CreateOrderInput): OrderRecord {
    const order = this.repo.create(input, this.correlation.id);
    this.audit.record({
      action: 'orders.create',
      detail: `${order.id}:${order.sku}`,
      correlationId: this.correlation.id,
    });
    return order;
  }
}
Service({ scope: 'request' })(OrdersService);

const requireOrderWriteHeader: GuardFn = (guardCtx) => {
  return guardCtx.get('x-order-write') === 'allow';
};

const orderEnvelopeInterceptor: InterceptorFn = async (ctx, next) => {
  const result = await next();
  ctx.set('x-orders-intercepted', '1');
  return result;
};

class OrderDomainFilter implements ExceptionFilter {
  catch(error: unknown, ctx: Context): Response | void {
    if (error instanceof OrderDomainError) {
      return ctx.json(
        {
          schema: 'nextrush.error.v1',
          error: error.code,
          code: error.code,
          message: error.message,
          status: error.status,
          handledBy: 'OrderDomainFilter',
        },
        error.status,
      );
    }
    throw error;
  }
}

export class OrdersController {
  static inject = [OrdersService] as const;

  constructor(private readonly orders: OrdersService) {}

  async list(ctx: Context): Promise<unknown> {
    const query = validated<{ query?: OrderQueryInput }>(ctx).query;
    const rawDelay = ctx.query.delayMs;
    const delayMs = typeof rawDelay === 'string' && rawDelay.length > 0 ? Number(rawDelay) : 0;
    return this.orders.listOrders(query?.minQty, Number.isFinite(delayMs) ? delayMs : 0);
  }

  getOne(ctx: Context): OrderRecord {
    return this.orders.getOrder(ctx.params.id ?? '');
  }

  create(ctx: Context): OrderRecord {
    const body = validated<{ body: CreateOrderInput }>(ctx).body;
    ctx.status = 201;
    return this.orders.createOrder(body);
  }
}

defineController({
  target: OrdersController,
  prefix: '/api/v1/orders',
  interceptors: [orderEnvelopeInterceptor],
  filters: [new OrderDomainFilter()],
  routes: [
    {
      method: 'GET',
      path: '/',
      handler: 'list',
      validate: { query: OrderQuerySchema },
    },
    {
      method: 'GET',
      path: '/:id',
      handler: 'getOne',
    },
    {
      method: 'POST',
      path: '/',
      handler: 'create',
      guards: [requireOrderWriteHeader],
      validate: { body: CreateOrderSchema },
    },
  ],
});

export class OrdersModule {}
Module({
  imports: [AuditModule],
  providers: [OrdersRepository, OrdersService],
  controllers: [OrdersController],
  exports: [OrdersService],
})(OrdersModule);
