import { describe, expect, it } from 'vitest';
import { bodyParser } from '@nextrush/body-parser';
import { createClassAuth } from '@nextrush/auth/class';
import { defineClassTenancy } from '@nextrush/tenancy/class';
import { createApp, errorHandler } from '../index.js';
import { toFetchHandler } from '../fetch.js';
import {
  buildScopePath,
  createAuth,
  getScopeId,
  okAuth,
  unauthenticated,
  type TenantScope,
} from '../auth.js';
import { header, okTenant, tenantNotFound } from '../tenancy.js';
import { analyzeSecurityPolicy, matrix } from '../ax.js';
import {
  Body,
  Controller,
  createToken,
  Get,
  GuardEffects,
  HttpCode,
  Module,
  Post,
  Query,
  registerModule,
  Service,
  UseGuard,
  type CanActivate,
  type GuardContext,
  type StandardSchemaV1,
} from '../class.js';

type SchoolRole = 'admin' | 'teacher';
type SchoolPerm = 'students:read' | 'students:write';
interface SchoolScopeMeta {
  readonly schoolSlug: string;
}

interface SchoolDb {
  findSchool(slug: string): { id: string; slug: string; active: boolean } | undefined;
  createStudent(schoolId: string, name: string, page: number): { id: string; schoolId: string; name: string; page: number };
}

function makeSchema<T>(
  validate: (input: unknown) => { value: T } | { issues: { message: string; path?: string[] }[] },
): StandardSchemaV1<unknown, T> {
  return { '~standard': { version: 1, vendor: 'e2e', validate } };
}

describe('full-stack multi-tenant SaaS class + auth + tenancy + AX E2E', () => {
  it('composes lazy DI, default tokens, prefix hierarchy, @Public elision, single-decorator validation, anti-spoofing, and AX matrix end-to-end', async () => {
    let dbInstantiations = 0;
    let auditInstantiations = 0;
    let identityMapCalls = 0;
    const auditLog: string[] = [];

    const DB_TOKEN = createToken<SchoolDb>('school:db');
    const GREETING_TOKEN = createToken<string>('school:greeting');
    const AUDIT_TOKEN = createToken<(entry: string) => void>('school:audit', {
      lazy: true,
      useFactory: () => {
        auditInstantiations++;
        return (entry: string) => {
          auditLog.push(entry);
        };
      },
    });

    const schools: Record<string, { id: string; slug: string; active: boolean }> = {
      alpha: { id: 'school-alpha', slug: 'alpha', active: true },
      beta: { id: 'school-beta', slug: 'beta', active: true },
    };

    const schoolTenancy = defineClassTenancy('school')
      .from(header('x-school-slug', { forbidWhenCookiePresent: ['better-auth.'] }))
      .scopes('campus')
      .inject(DB_TOKEN)
      .resolve((db) => ({ value }) => {
        const school = db.findSchool(value);
        if (!school) return tenantNotFound();
        return okTenant(school.id, { slug: school.slug });
      })
      .resolveScope(() => ({ tenant, kind, value }) =>
        value === 'campus-1' ? [...tenant.path, { kind, id: value }] : tenantNotFound(),
      )
      .build();

    const auth = createAuth<SchoolRole, SchoolPerm, SchoolScopeMeta>({
      provider: {
        name: 'bearer',
        authenticate(ctx) {
          const authHeader = ctx.get('authorization');
          if (!authHeader) return unauthenticated();
          if (authHeader === 'Bearer alpha-admin') {
            const path = buildScopePath([['campus', 'campus-1']]);
            const scope: TenantScope<SchoolScopeMeta> = {
              tenantId: 'school-alpha',
              path,
              metadata: { schoolSlug: 'alpha' },
            };
            return okAuth<SchoolRole, SchoolPerm, SchoolScopeMeta>({
              id: 'user-1',
              type: 'user',
              method: 'bearer',
              scope,
              grants: [
                {
                  tenantId: 'school-alpha',
                  path,
                  roles: ['admin'],
                  permissions: ['students:read', 'students:write'],
                },
              ],
            });
          }
          if (authHeader === 'Bearer alpha-readonly') {
            const path = buildScopePath({ campus: 'campus-1' });
            const scope: TenantScope<SchoolScopeMeta> = {
              tenantId: 'school-alpha',
              path,
              metadata: { schoolSlug: 'alpha' },
            };
            return okAuth<SchoolRole, SchoolPerm, SchoolScopeMeta>({
              id: 'user-2',
              type: 'user',
              method: 'bearer',
              scope,
              grants: [
                {
                  tenantId: 'school-alpha',
                  path,
                  roles: ['teacher'],
                  permissions: ['students:read'],
                },
              ],
            });
          }
          return unauthenticated();
        },
      },
    });

    interface AppIdentity {
      readonly userId: string;
      readonly schoolId: string;
      readonly campusId: string | undefined;
      readonly slug: string | undefined;
    }

    const classAuth = createClassAuth(auth, {
      mapIdentity(a): AppIdentity {
        identityMapCalls++;
        return {
          userId: a.principal.id,
          schoolId: a.scope?.tenantId ?? 'none',
          campusId: getScopeId(a.scope, 'campus'),
          slug: a.scope?.metadata?.schoolSlug,
        };
      },
    });

    @Service()
    class CampusPolicyService {
      isAllowed(campusId: string | undefined): boolean {
        return campusId === 'campus-1';
      }
    }

    @Service()
    @GuardEffects('authz')
    class CampusActiveGuard implements CanActivate {
      static readonly inject = [CampusPolicyService] as const;
      private readonly policy: CampusPolicyService;
      constructor(policy: CampusPolicyService) {
        this.policy = policy;
      }

      canActivate(gc: GuardContext): boolean {
        const identity = classAuth.getIdentity(gc);
        return this.policy.isAllowed(identity?.campusId);
      }
    }

    const createStudentBody = makeSchema<{ name: string }>((raw) => {
      if (typeof raw !== 'object' || raw === null || typeof (raw as { name?: unknown }).name !== 'string') {
        return { issues: [{ message: 'name must be a string', path: ['name'] }] };
      }
      const trimmed = (raw as { name: string }).name.trim();
      if (trimmed.length === 0) {
        return { issues: [{ message: 'name cannot be empty', path: ['name'] }] };
      }
      return { value: { name: trimmed } };
    });

    const listQuery = makeSchema<{ page: number }>((raw) => {
      const pageRaw = typeof raw === 'object' && raw !== null ? (raw as { page?: unknown }).page : undefined;
      const page = pageRaw === undefined ? 1 : Number(pageRaw);
      if (!Number.isInteger(page) || page < 1) {
        return { issues: [{ message: 'page must be >= 1', path: ['page'] }] };
      }
      return { value: { page } };
    });

    @Controller('/health')
    @classAuth.Public({ tenant: 'skip' })
    class HealthController {
      static readonly inject = [GREETING_TOKEN] as const;
      private readonly greeting: string;
      constructor(greeting: string) {
        this.greeting = greeting;
      }

      @Get('/')
      check() {
        return { ok: true, greeting: this.greeting };
      }
    }

    @Controller('/campuses/:campusId/students')
    @schoolTenancy.Narrow('campus', 'campusId')
    @UseGuard(CampusActiveGuard)
    class StudentsController {
      static readonly inject = [DB_TOKEN, AUDIT_TOKEN] as const;
      private readonly db: SchoolDb;
      private readonly audit: (entry: string) => void;
      constructor(db: SchoolDb, audit: (entry: string) => void) {
        this.db = db;
        this.audit = audit;
      }

      @Post('/')
      @HttpCode(201)
      @classAuth.RequirePermission('students:write')
      create(
        @Body(createStudentBody) body: { name: string },
        @Query(listQuery) query: { page: number },
        @classAuth.CurrentIdentity() identity: AppIdentity,
        @classAuth.CurrentIdentity() identityAgain: AppIdentity,
        @schoolTenancy.CurrentTenant() tenant: ReturnType<typeof schoolTenancy.require>,
      ) {
        expect(identityAgain).toBe(identity);
        this.audit(`create:${tenant.tenantId}:${identity.userId}:${body.name}`);
        return {
          student: this.db.createStudent(tenant.tenantId, body.name, query.page),
          slug: identity.slug,
          campusId: identity.campusId,
        };
      }
    }

    @Module({
      providers: [
        {
          provide: DB_TOKEN,
          lazy: true,
          useFactory: (): SchoolDb => {
            dbInstantiations++;
            return {
              findSchool: (slug) => schools[slug],
              createStudent: (schoolId, name, page) => ({ id: 'stu-1', schoolId, name, page }),
            };
          },
        },
        { provide: GREETING_TOKEN, useValue: 'default-greeting' },
      ],
      exports: [DB_TOKEN, GREETING_TOKEN],
    })
    class InfraModule {}

    @Module({
      prefix: '/academics',
      imports: [InfraModule, schoolTenancy.module({ imports: [InfraModule] })],
      providers: [CampusPolicyService],
      controllers: [StudentsController],
    })
    class AcademicsModule {}

    @Module({
      prefix: '/v1',
      imports: [InfraModule, schoolTenancy.module({ imports: [InfraModule] }), AcademicsModule],
      controllers: [HealthController],
    })
    class AppModule {}

    const app = createApp();
    app.use(errorHandler());
    app.use(bodyParser());

    const reg = registerModule(app, AppModule, {
      prefix: '/api',
      guards: [schoolTenancy.Guard, classAuth.SessionGuard],
      validation: { errorStatus: 422 },
      lazySingletons: true,
      providers: [{ provide: GREETING_TOKEN, useValue: 'overridden-greeting' }],
    });
    await app.ready();

    expect(dbInstantiations).toBe(0);
    expect(auditInstantiations).toBe(0);

    const handler = toFetchHandler(app);

    const healthRes = await handler(new Request('http://localhost/api/v1/health'));
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, greeting: 'overridden-greeting' });
    expect(dbInstantiations).toBe(0);
    expect(auditInstantiations).toBe(0);

    const spoofedRes = await handler(
      new Request('http://localhost/api/v1/academics/campuses/campus-1/students', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-school-slug': 'alpha',
          cookie: 'better-auth.session_token=secret',
          authorization: 'Bearer alpha-admin',
        },
        body: JSON.stringify({ name: 'Ada' }),
      }),
    );
    expect(spoofedRes.status).toBe(403);
    const spoofedBody = (await spoofedRes.json()) as { code?: string };
    expect(spoofedBody.code).toBe('TENANT_AUTH_MISMATCH');

    const crossTenantRes = await handler(
      new Request('http://localhost/api/v1/academics/campuses/campus-1/students', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-school-slug': 'beta',
          authorization: 'Bearer alpha-admin',
        },
        body: JSON.stringify({ name: 'Ada' }),
      }),
    );
    expect(crossTenantRes.status).toBe(403);

    const forbiddenPermRes = await handler(
      new Request('http://localhost/api/v1/academics/campuses/campus-1/students', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-school-slug': 'alpha',
          authorization: 'Bearer alpha-readonly',
        },
        body: JSON.stringify({ name: 'Ada' }),
      }),
    );
    expect(forbiddenPermRes.status).toBe(403);

    const invalidBodyRes = await handler(
      new Request('http://localhost/api/v1/academics/campuses/campus-1/students?page=2', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-school-slug': 'alpha',
          authorization: 'Bearer alpha-admin',
        },
        body: JSON.stringify({ name: '   ' }),
      }),
    );
    expect(invalidBodyRes.status).toBe(422);

    const createdRes = await handler(
      new Request('http://localhost/api/v1/academics/campuses/campus-1/students?page=2', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-school-slug': 'alpha',
          authorization: 'Bearer alpha-admin',
        },
        body: JSON.stringify({ name: '  Ada Lovelace  ' }),
      }),
    );
    expect(createdRes.status).toBe(201);
    expect(await createdRes.json()).toEqual({
      student: { id: 'stu-1', schoolId: 'school-alpha', name: 'Ada Lovelace', page: 2 },
      slug: 'alpha',
      campusId: 'campus-1',
    });
    expect(dbInstantiations).toBe(1);
    expect(auditInstantiations).toBe(1);
    expect(auditLog).toEqual(['create:school-alpha:user-1:Ada Lovelace']);
    expect(identityMapCalls).toBeGreaterThanOrEqual(1);

    const secChecks = analyzeSecurityPolicy(app.compile());
    const opaqueFindings = secChecks.filter((f) => f.code === 'NR_SEC_OPAQUE_GUARD');
    const unauthMutFindings = secChecks.filter((f) => f.code === 'NR_SEC_UNAUTHORIZED_MUTATION');
    expect(opaqueFindings).toHaveLength(0);
    expect(unauthMutFindings).toHaveLength(0);

    const secMatrix = matrix(app);
    const healthRow = secMatrix.rows.find((r) => r.path === '/api/v1/health');
    const studentsRow = secMatrix.rows.find(
      (r) => r.path === '/api/v1/academics/campuses/:campusId/students',
    );
    expect(healthRow?.authPolicy).toBe('public');
    expect(healthRow?.authenticated).toBe(false);
    expect(healthRow?.tenantScoped).toBe(false);
    expect(studentsRow?.authenticated).toBe(true);
    expect(studentsRow?.authorized).toBe(true);
    expect(studentsRow?.validatesInput).toBe(true);
    expect(studentsRow?.tenantScoped).toBe(true);

    await reg.shutdown();
  });

  it('rejects route compilation with TENANT_CONFIG_INVALID when global auth guard precedes controller tenancy guard', () => {
    const auth = createAuth({
      provider: {
        name: 'bearer',
        authenticate: () => unauthenticated(),
      },
    });
    const classAuth = createClassAuth(auth);
    const tenancy = defineClassTenancy('ordered')
      .from(header('x-tenant-id'))
      .resolve(() => ({ value }) => okTenant(value, {}))
      .build();

    @Controller('/items')
    @UseGuard(tenancy.Guard)
    class MisorderedController {
      @Get('/')
      list() {
        return { ok: true };
      }
    }

    @Module({
      imports: [tenancy.module()],
      controllers: [MisorderedController],
    })
    class MisorderedModule {}

    const app = createApp();
    expect(() =>
      registerModule(app, MisorderedModule, {
        guards: [classAuth.SessionGuard],
      }),
    ).toThrow(/TENANT_CONFIG_INVALID|before tenancy/i);
  });
});
