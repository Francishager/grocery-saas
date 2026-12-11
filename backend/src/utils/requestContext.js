import { AsyncLocalStorage } from 'node:async_hooks';

// Request-scoped tenant context used by the Prisma tenant guard.
// Populated by authenticateToken; empty for public/unauthenticated routes.
export const requestContext = new AsyncLocalStorage();

export function runWithRequestContext(context, fn) {
  return requestContext.run(context, fn);
}

export function currentRequestContext() {
  return requestContext.getStore() || null;
}
