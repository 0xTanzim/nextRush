# CRUD, Database Layering, and Pagination

Keep HTTP concerns, business rules, and SQL/ORM queries in separate layers:

```text
routes | controllers  ->  services  ->  repositories
```

- **Routes / controllers** validate input, call one service method, and return the HTTP status and JSON body.
- **Services** enforce business rules and throw domain errors (`NotFoundError`, `ConflictError`). Never pass `ctx`, `Request`, or `Response` into a service.
- **Repositories** run parameterized queries (Drizzle, Prisma, or raw SQL), return plain records, and translate database constraint errors into domain errors.

## Install validation

```bash
bun add @nextrush/validation zod
```

## 1. Schemas with Zod coercion (`items.schema.ts`)

Query parameters arrive as strings. Use `z.coerce.number()` for `page` and `limit`, and an explicit allowlist enum for `sort` so user input never lands in a SQL `ORDER BY` identifier.

```typescript
import { z } from 'zod';

export const itemIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const listItemsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['created_at', 'name']).default('created_at'),
  order: z.enum(['asc', 'desc']).default('desc'),
  search: z.string().trim().min(1).max(100).optional(),
});

export const createItemBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9-]+$/).max(80),
});

export const updateItemBodySchema = createItemBodySchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: 'Provide at least one field to update' },
);

export type ListItemsQuery = z.infer<typeof listItemsQuerySchema>;
export type CreateItemInput = z.infer<typeof createItemBodySchema>;
export type UpdateItemInput = z.infer<typeof updateItemBodySchema>;
```

## 2. Repository boundary (`items.repository.ts`)

Swap Drizzle, Prisma, or raw SQL inside this file without changing services or routes. Translate unique-key violations into `ConflictError` (409) so driver error shapes never leak to clients.

```typescript
import { ConflictError } from 'nextrush';
import type { CreateItemInput, ListItemsQuery, UpdateItemInput } from './items.schema.js';

export interface ItemRecord {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly createdAt: string;
}

export interface PaginatedResult<T> {
  readonly items: readonly T[];
  readonly total: number;
}

export interface ItemsRepository {
  list(query: ListItemsQuery): Promise<PaginatedResult<ItemRecord>>;
  findById(id: string): Promise<ItemRecord | null>;
  create(input: CreateItemInput): Promise<ItemRecord>;
  update(id: string, input: UpdateItemInput): Promise<ItemRecord | null>;
  delete(id: string): Promise<boolean>;
}

function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const record = err as { code?: unknown; cause?: { code?: unknown } };
  // Postgres: 23505, Prisma: P2002, SQLite: SQLITE_CONSTRAINT_UNIQUE
  const code = record.code ?? record.cause?.code;
  return code === '23505' || code === 'P2002' || code === 'SQLITE_CONSTRAINT_UNIQUE';
}

export class SqlItemsRepository implements ItemsRepository {
  constructor(
    private readonly db: {
      query<T>(sql: string, params: readonly unknown[]): Promise<{ rows: T[] }>;
    },
  ) {}

  async list(query: ListItemsQuery): Promise<PaginatedResult<ItemRecord>> {
    const offset = (query.page - 1) * query.limit;
    const sortColumn = query.sort === 'name' ? 'name' : 'created_at';
    const direction = query.order === 'asc' ? 'ASC' : 'DESC';

    const params: unknown[] = [];
    let where = '';
    if (query.search) {
      params.push(`%${query.search}%`);
      where = `WHERE name ILIKE $${params.length}`;
    }

    const countResult = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM items ${where}`,
      params,
    );

    const rowsParams = [...params, query.limit, offset];
    const rowsResult = await this.db.query<ItemRecord>(
      `SELECT id, name, slug, created_at AS "createdAt"
       FROM items ${where}
       ORDER BY ${sortColumn} ${direction}, id ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      rowsParams,
    );

    return {
      items: rowsResult.rows,
      total: Number(countResult.rows[0]?.count ?? 0),
    };
  }

  async findById(id: string): Promise<ItemRecord | null> {
    const result = await this.db.query<ItemRecord>(
      'SELECT id, name, slug, created_at AS "createdAt" FROM items WHERE id = $1',
      [id],
    );
    return result.rows[0] ?? null;
  }

  async create(input: CreateItemInput): Promise<ItemRecord> {
    try {
      const result = await this.db.query<ItemRecord>(
        `INSERT INTO items (name, slug)
         VALUES ($1, $2)
         RETURNING id, name, slug, created_at AS "createdAt"`,
        [input.name, input.slug],
      );
      return result.rows[0]!;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictError(`Item with slug "${input.slug}" already exists`, {
          code: 'ITEM_SLUG_CONFLICT',
        });
      }
      throw err;
    }
  }

  async update(id: string, input: UpdateItemInput): Promise<ItemRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (input.name !== undefined) {
      params.push(input.name);
      sets.push(`name = $${params.length}`);
    }
    if (input.slug !== undefined) {
      params.push(input.slug);
      sets.push(`slug = $${params.length}`);
    }
    params.push(id);

    try {
      const result = await this.db.query<ItemRecord>(
        `UPDATE items SET ${sets.join(', ')}
         WHERE id = $${params.length}
         RETURNING id, name, slug, created_at AS "createdAt"`,
        params,
      );
      return result.rows[0] ?? null;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictError(`Item with slug "${input.slug}" already exists`, {
          code: 'ITEM_SLUG_CONFLICT',
        });
      }
      throw err;
    }
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.db.query<{ id: string }>(
      'DELETE FROM items WHERE id = $1 RETURNING id',
      [id],
    );
    return result.rows.length > 0;
  }
}
```

With Drizzle or Prisma, follow the same contract: pass typed inputs, map the `sort` enum to explicit column references, and convert unique violations (`P2002` in Prisma, `err.cause?.code === '23505'` in Drizzle + pg) to `ConflictError`.

## 3. Service layer (`items.service.ts`)

Keep services free of `ctx`. They accept validated inputs, return domain objects or pagination envelopes, and throw `NotFoundError` / `ConflictError`.

```typescript
import { NotFoundError } from 'nextrush';
import type { ItemRecord, ItemsRepository } from './items.repository.js';
import type { CreateItemInput, ListItemsQuery, UpdateItemInput } from './items.schema.js';

export interface ItemPage {
  readonly items: readonly ItemRecord[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
}

export class ItemsService {
  constructor(private readonly repo: ItemsRepository) {}

  async list(query: ListItemsQuery): Promise<ItemPage> {
    const { items, total } = await this.repo.list(query);
    return {
      items,
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getById(id: string): Promise<ItemRecord> {
    const item = await this.repo.findById(id);
    if (item === null) {
      throw new NotFoundError(`Item ${id} not found`, { code: 'ITEM_NOT_FOUND' });
    }
    return item;
  }

  create(input: CreateItemInput): Promise<ItemRecord> {
    return this.repo.create(input);
  }

  async update(id: string, input: UpdateItemInput): Promise<ItemRecord> {
    const updated = await this.repo.update(id, input);
    if (updated === null) {
      throw new NotFoundError(`Item ${id} not found`, { code: 'ITEM_NOT_FOUND' });
    }
    return updated;
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.repo.delete(id);
    if (!deleted) {
      throw new NotFoundError(`Item ${id} not found`, { code: 'ITEM_NOT_FOUND' });
    }
  }
}
```

## 4. Functional routes (`items.routes.ts`)

Read coerced values via `validated.query(ctx)`, `validated.params(ctx)`, and `validated.body(ctx)` so your handlers receive typed Zod outputs instead of raw strings.

```typescript
import { createRouter } from 'nextrush';
import { validate, validated } from '@nextrush/validation';
import {
  createItemBodySchema,
  itemIdParamSchema,
  listItemsQuerySchema,
  updateItemBodySchema,
  type CreateItemInput,
  type ListItemsQuery,
  type UpdateItemInput,
} from './items.schema.js';
import type { ItemsService } from './items.service.js';

export function createItemsRouter(service: ItemsService) {
  const router = createRouter();

  router.get('/', validate({ query: listItemsQuerySchema }), async (ctx) => {
    const query = validated.query<ListItemsQuery>(ctx)!;
    const page = await service.list(query);
    ctx.json(page);
  });

  router.get('/:id', validate({ params: itemIdParamSchema }), async (ctx) => {
    const params = validated.params<{ id: string }>(ctx)!;
    ctx.json(await service.getById(params.id));
  });

  router.post('/', validate({ body: createItemBodySchema }), async (ctx) => {
    const body = validated.body<CreateItemInput>(ctx)!;
    const item = await service.create(body);
    ctx.json(item, { status: 201, headers: { Location: `/items/${item.id}` } });
  });

  router.patch(
    '/:id',
    validate({ params: itemIdParamSchema, body: updateItemBodySchema }),
    async (ctx) => {
      const params = validated.params<{ id: string }>(ctx)!;
      const body = validated.body<UpdateItemInput>(ctx)!;
      ctx.json(await service.update(params.id, body));
    },
  );

  router.delete('/:id', validate({ params: itemIdParamSchema }), async (ctx) => {
    const params = validated.params<{ id: string }>(ctx)!;
    await service.remove(params.id);
    ctx.status = 204;
    ctx.send(null);
  });

  return router;
}
```

## 5. Class controller alternative (`items.controller.ts`)

Use the same `ItemsService` and schemas with `nextrush/class` decorators and zero-`reflect-metadata` DI (`static readonly inject = [...] as const`):

```typescript
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Validate,
  Validated,
} from 'nextrush/class';
import {
  createItemBodySchema,
  itemIdParamSchema,
  listItemsQuerySchema,
  updateItemBodySchema,
  type CreateItemInput,
  type ListItemsQuery,
  type UpdateItemInput,
} from './items.schema.js';
import { ItemsService } from './items.service.js';

@Controller('/items')
export class ItemsController {
  static readonly inject = [ItemsService] as const;

  constructor(private readonly service: ItemsService) {}

  @Get('/')
  @Validate({ query: listItemsQuerySchema })
  list(@Validated('query') query: ListItemsQuery) {
    return this.service.list(query);
  }

  @Get('/:id')
  @Validate({ params: itemIdParamSchema })
  getById(@Validated('params') params: { id: string }) {
    return this.service.getById(params.id);
  }

  @Post('/')
  @HttpCode(201)
  @Validate({ body: createItemBodySchema })
  create(@Validated('body') body: CreateItemInput) {
    return this.service.create(body);
  }

  @Patch('/:id')
  @Validate({ params: itemIdParamSchema, body: updateItemBodySchema })
  update(
    @Validated('params') params: { id: string },
    @Validated('body') body: UpdateItemInput,
  ) {
    return this.service.update(params.id, body);
  }

  @Delete('/:id')
  @HttpCode(204)
  @Validate({ params: itemIdParamSchema })
  async remove(@Validated('params') params: { id: string }) {
    await this.service.remove(params.id);
  }
}
```

Keep `@Service()` on `ItemsService` when wiring it through a `@Module`.
