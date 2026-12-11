import { ForbiddenError, UnauthorizedError, type Middleware } from 'nextrush';

export const requestTraceMiddleware: Middleware = async (ctx, next) => {
  const stages = (ctx.state.stages as string[] | undefined) ?? [];
  stages.push('mw:trace:before');
  ctx.state.stages = stages;
  if (ctx.query.noisy === '1') {
    console.log(`sandbox noisy middleware: ${ctx.method} ${ctx.path}`);
  }
  await next();
  stages.push('mw:trace:after');
  if (!ctx.responded) {
    ctx.set('x-sandbox-stages', stages.join('>'));
  }
};

export const requireAuth: Middleware = async (ctx, next) => {
  const stages = (ctx.state.stages as string[] | undefined) ?? [];
  stages.push('mw:auth');
  ctx.state.stages = stages;
  const header = ctx.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing Bearer token', {
      code: 'SANDBOX_AUTH_REQUIRED',
      details: { header: 'authorization' },
    });
  }
  const token = header.slice('Bearer '.length).trim();
  if (token !== 'valid-token' && token !== 'admin-token') {
    throw new UnauthorizedError('Invalid Bearer token', { code: 'SANDBOX_AUTH_INVALID' });
  }
  ctx.state.principal = token === 'admin-token' ? 'admin' : 'member';
  await next();
};

export const requireAdmin: Middleware = async (ctx, next) => {
  const stages = (ctx.state.stages as string[] | undefined) ?? [];
  stages.push('mw:admin');
  ctx.state.stages = stages;
  const roleHeader = ctx.headers['x-role'];
  if (ctx.state.principal !== 'admin' && roleHeader !== 'admin') {
    throw new ForbiddenError('Admin role required', { code: 'SANDBOX_ADMIN_REQUIRED' });
  }
  await next();
};
