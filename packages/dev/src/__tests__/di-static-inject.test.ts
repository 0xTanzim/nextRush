import { describe, expect, it } from 'vitest';
import swc from '@swc/core';
import { synthesizeStaticInject } from '../loaders/di-static-inject.mjs';

describe('di-static-inject AST transform & E-8 diagnostics', () => {
  it('synthesizes static readonly inject for concrete class constructor parameters', () => {
    const source = `
import { Controller, Get } from 'nextrush/class';
import { UsersService } from './users.service.js';

@Controller('/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list() {
    return this.users.findAll();
  }
}
`;
    const res = synthesizeStaticInject(source, 'users.controller.ts', swc);
    expect(res.diagnostics).toEqual([]);
    expect(res.synthesizedCount).toBe(1);
    expect(res.code).toContain('static readonly inject = [UsersService] as const;');
  });

  it('skips classes that already declare static inject', () => {
    const source = `
import { Service } from 'nextrush/class';
class Repo {}

@Service()
export class UserService {
  static readonly inject = [Repo] as const;
  constructor(readonly repo: Repo) {}
}
`;
    const res = synthesizeStaticInject(source, 'user.service.ts', swc);
    expect(res.diagnostics).toEqual([]);
    expect(res.synthesizedCount).toBe(0);
    expect(res.code).toBe(source);
  });

  it('emits E-8 diagnostics when constructor uses import type, interface, or primitive without @inject', () => {
    const source = `
import { Service } from 'nextrush/class';
import type { Mailer } from './mailer.js';

@Service()
export class AuthService {
  constructor(mailer: Mailer, prefix: string) {}
}
`;
    const res = synthesizeStaticInject(source, 'auth.service.ts', swc);
    expect(res.synthesizedCount).toBe(0);
    expect(res.diagnostics.length).toBe(2);
    expect(res.diagnostics[0]!.message).toContain('import type');
    expect(res.diagnostics[1]!.message).toContain('non-class type');
  });
});
