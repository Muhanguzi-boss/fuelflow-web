/**
 * UNIT TESTS (white-box) - middleware, error handler, shift state machine, stock-status logic and DTO mappers.
 * Express request/response objects are replaced by small fakes, so no HTTP server and no database are used.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../../src/config/env';
import { AppError, forbidden } from '../../src/lib/errors';
import { authorize, MANAGERS, signToken } from '../../src/middleware/auth';
import { validate } from '../../src/middleware/validate';
import { errorHandler, notFoundHandler } from '../../src/middleware/errorHandler';
import { stockStatus } from '../../src/modules/tanks/inventory.service';
import { tankDto } from '../../src/modules/tanks/tanks.service';
import { saleDto } from '../../src/modules/sales/sales.service';
import { SHIFT_TRANSITIONS } from '../../src/modules/shifts/shifts.service';

afterEach(() => vi.restoreAllMocks());

/** Minimal fake of Express's res: records status and JSON body. */
function fakeRes() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(c: number) {
      res.statusCode = c;
      return res;
    },
    json(b: unknown) {
      res.body = b;
      return res;
    },
  };
  return res;
}
const callAuthorize = (roles: Parameters<typeof authorize>, user?: { role: 'OWNER' | 'MANAGER' | 'ATTENDANT' }) => {
  const next = vi.fn();
  authorize(...roles)({ user } as never, {} as never, next);
  return next;
};
const run = (err: unknown) => {
  const res = fakeRes();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  errorHandler(err, {} as never, res as never, vi.fn());
  return res;
};
const prismaErr = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('boom', { code, clientVersion: 'test', meta });

describe('auth.ts - authorize()', () => {
  it('UT-042 no authenticated user -> 401 UNAUTHORIZED passed to next()', () => {
    const next = callAuthorize(['OWNER'] as never, undefined);
    const err = next.mock.calls[0][0] as AppError;
    expect([err.status, err.code]).toEqual([401, 'UNAUTHORIZED']);
  });

  it('UT-043 user with a role that is not allowed -> 403 FORBIDDEN', () => {
    const next = callAuthorize(['OWNER', 'MANAGER'] as never, { role: 'ATTENDANT' });
    const err = next.mock.calls[0][0] as AppError;
    expect([err.status, err.code]).toEqual([403, 'FORBIDDEN']);
  });

  it('UT-044 user with an allowed role -> next() called with no error (each listed role)', () => {
    for (const role of ['OWNER', 'MANAGER'] as const) {
      const next = callAuthorize(['OWNER', 'MANAGER'] as never, { role });
      expect(next).toHaveBeenCalledOnce();
      expect(next.mock.calls[0]).toEqual([]);
    }
  });

  it('UT-045 MANAGERS constant contains exactly OWNER and MANAGER (never ATTENDANT)', () => {
    expect([...MANAGERS].sort()).toEqual(['MANAGER', 'OWNER']);
  });
});

describe('auth.ts - signToken()', () => {
  it('UT-046 token carries subject and token version and verifies with the configured secret', () => {
    const t = signToken({ id: 'user-1', tokenVersion: 7 });
    const p = jwt.verify(t, env.JWT_SECRET) as jwt.JwtPayload;
    expect(p.sub).toBe('user-1');
    expect(p.tv).toBe(7);
  });

  it('UT-047 token expires after the configured lifetime and fails with a different secret', () => {
    const t = signToken({ id: 'u', tokenVersion: 0 });
    const p = jwt.decode(t) as jwt.JwtPayload;
    expect(env.JWT_EXPIRES_IN).toBe('1h'); // test environment value (.env.test)
    expect(p.exp! - p.iat!).toBe(3600);
    expect(() => jwt.verify(t, 'x'.repeat(40))).toThrow();
  });
});

describe('validate.ts', () => {
  it('UT-048 replaces body, query and params with the parsed (coerced) values and calls next()', () => {
    const req = { body: { n: '5' }, query: { page: '2' }, params: { id: 'x' } } as never as Record<string, unknown>;
    const next = vi.fn();
    validate({
      body: z.object({ n: z.coerce.number() }),
      query: z.object({ page: z.coerce.number() }),
      params: z.object({ id: z.string() }),
    })(req as never, {} as never, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.body).toEqual({ n: 5 });
    expect(req.query).toEqual({ page: 2 });
    expect(req.params).toEqual({ id: 'x' });
  });

  it('UT-049 invalid input is forwarded to next() as a ZodError and the request is not modified', () => {
    const req = { body: { n: 'abc' } } as never as Record<string, unknown>;
    const next = vi.fn();
    validate({ body: z.object({ n: z.number() }) })(req as never, {} as never, next);
    expect(next.mock.calls[0][0]).toBeInstanceOf(z.ZodError);
    expect(req.body).toEqual({ n: 'abc' });
  });

  it('UT-050 a missing body is treated as an empty object', () => {
    const req = {} as never as Record<string, unknown>;
    const next = vi.fn();
    validate({ body: z.object({ a: z.string().default('d') }) })(req as never, {} as never, next);
    expect(req.body).toEqual({ a: 'd' });
  });
});

describe('errorHandler.ts', () => {
  it('UT-051 ZodError -> 400 VALIDATION_ERROR listing each field and message', () => {
    const parsed = z.object({ a: z.string(), b: z.object({ c: z.number() }) }).safeParse({ a: 1, b: { c: 'x' } });
    const res = run((parsed as { error: z.ZodError }).error);
    expect(res.statusCode).toBe(400);
    const body = res.body as { error: { code: string; details: { field: string; message: string }[] } };
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.field).sort()).toEqual(['a', 'b.c']);
  });

  it('UT-052 AppError -> its own status, code, message and details', () => {
    const res = run(new AppError(422, 'INSUFFICIENT_STOCK', 'no fuel', { availableLitres: '1' }));
    expect(res.statusCode).toBe(422);
    expect(res.body).toEqual({ error: { code: 'INSUFFICIENT_STOCK', message: 'no fuel', details: { availableLitres: '1' } } });
    expect(run(forbidden()).statusCode).toBe(403);
  });

  it('UT-053 Prisma P2002 (unique violation) -> 409 DUPLICATE naming the field(s)', () => {
    const res = run(prismaErr('P2002', { target: ['supplierId', 'invoiceReference'] }));
    expect(res.statusCode).toBe(409);
    const e = (res.body as { error: { code: string; message: string } }).error;
    expect(e.code).toBe('DUPLICATE');
    expect(e.message).toContain('supplierId, invoiceReference');
    expect(run(prismaErr('P2002', { target: 'email' })).statusCode).toBe(409); // string target
    expect((run(prismaErr('P2002')).body as { error: { message: string } }).error.message).toContain('this value'); // no target
  });

  it('UT-054 Prisma P2025 -> 404, P2028 -> 503 BUSY, P2034 -> 409 CONFLICT', () => {
    expect(run(prismaErr('P2025')).statusCode).toBe(404);
    const busy = run(prismaErr('P2028'));
    expect([busy.statusCode, (busy.body as { error: { code: string } }).error.code]).toEqual([503, 'BUSY']);
    const conflict = run(prismaErr('P2034'));
    expect([conflict.statusCode, (conflict.body as { error: { code: string } }).error.code]).toEqual([409, 'CONFLICT']);
  });

  it('UT-055 malformed JSON body (entity.parse.failed) -> 400 BAD_JSON', () => {
    const res = run(Object.assign(new Error('Unexpected token'), { type: 'entity.parse.failed' }));
    expect([res.statusCode, (res.body as { error: { code: string } }).error.code]).toEqual([400, 'BAD_JSON']);
  });

  it('UT-056 unknown errors -> 500 with a generic message that does not leak internals, and are logged', () => {
    const res = run(new Error('password=hunter2 at /srv/app/secret.ts'));
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
    expect((res.body as { error: { code: string } }).error.code).toBe('INTERNAL_ERROR');
    expect(console.error).toHaveBeenCalled();
  });

  it('UT-057 an unrecognised Prisma error code falls through to the generic 500 path', () => {
    expect(run(prismaErr('P9999')).statusCode).toBe(500);
  });

  it('UT-058 notFoundHandler -> 404 JSON naming the method and path', () => {
    const res = fakeRes();
    notFoundHandler({ method: 'GET', path: '/api/nope' } as never, res as never, vi.fn());
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route GET /api/nope not found' } });
  });
});

describe('shifts.service.ts - SHIFT_TRANSITIONS state machine', () => {
  const states = ['SCHEDULED', 'ACTIVE', 'CLOSED', 'RECONCILED', 'CANCELLED'] as const;

  it('UT-059 legal transitions are exactly SCHEDULED->ACTIVE|CANCELLED, ACTIVE->CLOSED, CLOSED->RECONCILED', () => {
    expect(SHIFT_TRANSITIONS).toEqual({
      SCHEDULED: ['ACTIVE', 'CANCELLED'],
      ACTIVE: ['CLOSED'],
      CLOSED: ['RECONCILED'],
      RECONCILED: [],
      CANCELLED: [],
    });
  });

  it('UT-060 RECONCILED and CANCELLED are terminal; no state can move backwards or skip a step', () => {
    expect(SHIFT_TRANSITIONS.RECONCILED).toHaveLength(0);
    expect(SHIFT_TRANSITIONS.CANCELLED).toHaveLength(0);
    const order = ['SCHEDULED', 'ACTIVE', 'CLOSED', 'RECONCILED'];
    for (const from of states) {
      for (const to of SHIFT_TRANSITIONS[from]) {
        if (to === 'CANCELLED') continue;
        expect(order.indexOf(to) - order.indexOf(from), `${from}->${to}`).toBe(1);
      }
    }
  });
});

describe('inventory.service.ts - stockStatus()', () => {
  it('UT-061 EMPTY at zero (and below zero) regardless of the threshold', () => {
    expect(stockStatus(0, 100)).toBe('EMPTY');
    expect(stockStatus('0.000', 0)).toBe('EMPTY');
    expect(stockStatus(-1, 100)).toBe('EMPTY');
  });

  it('UT-062 LOW_STOCK when quantity <= threshold (boundary is inclusive)', () => {
    expect(stockStatus(100, 100)).toBe('LOW_STOCK');
    expect(stockStatus('99.999', 100)).toBe('LOW_STOCK');
    expect(stockStatus('0.001', 100)).toBe('LOW_STOCK');
  });

  it('UT-063 NORMAL just above the threshold, and with a zero threshold while fuel remains', () => {
    expect(stockStatus('100.001', 100)).toBe('NORMAL');
    expect(stockStatus(1, 0)).toBe('NORMAL');
  });
});

describe('DTO mappers', () => {
  const fakeTank = (qty: string, cap: string) =>
    ({
      id: 't1',
      name: 'Tank A',
      fuelTypeId: 'f1',
      capacityLitres: new Prisma.Decimal(cap),
      currentQuantityLitres: new Prisma.Decimal(qty),
      lowStockThresholdLitres: new Prisma.Decimal('100'),
      isActive: true,
      lowStockAlerted: true,
      fuelType: { id: 'f1', name: 'Petrol', code: 'PET', isActive: true },
    }) as never;

  it('UT-064 tankDto adds stockStatus and fillPercent (1 decimal) and hides the internal lowStockAlerted flag', () => {
    const dto = tankDto(fakeTank('333', '1000')) as unknown as Record<string, unknown>;
    expect(dto.stockStatus).toBe('NORMAL');
    expect(dto.fillPercent).toBe(33.3);
    expect('lowStockAlerted' in dto).toBe(false);
  });

  it('UT-065 tankDto reports 100% for a full tank, 0% and EMPTY for an empty tank', () => {
    const full = tankDto(fakeTank('1000', '1000')) as unknown as Record<string, unknown>;
    expect(full.fillPercent).toBe(100);
    const empty = tankDto(fakeTank('0', '1000')) as unknown as Record<string, unknown>;
    expect([empty.fillPercent, empty.stockStatus]).toEqual([0, 'EMPTY']);
  });

  it('UT-066 saleDto flattens the shift relation into shiftId and attendant', () => {
    const row = { id: 's1', saleReference: 'FF-1', shift: { id: 'sh1', attendantId: 'a1', attendant: { id: 'a1', fullName: 'Ann' } } } as never;
    const dto = saleDto(row) as unknown as Record<string, unknown>;
    expect(dto.shiftId).toBe('sh1');
    expect(dto.attendant).toEqual({ id: 'a1', fullName: 'Ann' });
    expect('shift' in dto).toBe(false);
  });
});
