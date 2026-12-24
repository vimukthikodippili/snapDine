import { Prisma } from '@prisma/client';

// True when `error` is a unique-constraint violation, optionally on a
// specific field. Use it only where a service wants a *more specific* error
// than the global filter's generic RESOURCE_CONFLICT (e.g. "email in use").
export function isUniqueViolation(error: unknown, field?: string): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return false;
  }
  if (!field) return true;
  const target = error.meta?.target;
  return Array.isArray(target)
    ? target.includes(field)
    : typeof target === 'string' && target.includes(field);
}
