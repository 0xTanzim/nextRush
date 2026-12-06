import type { Context, StandardSchemaV1 } from '@nextrush/types';

export type ValidationTarget = 'body' | 'query' | 'params';

export type RequestSchemas = Partial<Record<ValidationTarget, StandardSchemaV1>>;

export interface ValidateOptions {
  errorStatus?: number;
}

export interface ValidatedInput<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
> {
  body?: TBody;
  query?: TQuery;
  params?: TParams;
}

export interface ValidatedAccessor {
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  <T extends ValidatedInput = ValidatedInput>(ctx: Context): T;

  <TBody = unknown, TQuery = unknown, TParams = unknown>(
    ctx: Context
  ): ValidatedInput<TBody, TQuery, TParams>;

  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  query<T = unknown>(ctx: Context): T | undefined;

  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  params<T = unknown>(ctx: Context): T | undefined;

  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  body<T = unknown>(ctx: Context): T | undefined;
}
