/**
 * UNIT TESTS (white-box) - pure library functions: decimal, csv, pagination, time, schemas, errors.
 * No HTTP and no database access: every test calls the unit directly.
 * Each test name starts with its test ID (UT-nnn) so that results can be traced to the report.
 */
import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { env } from '../../src/config/env';
import { D, lineTotal, roundLitres, roundMoney, ZERO } from '../../src/lib/decimal';
import { toCsv } from '../../src/lib/csv';
import { pageArgs, pageMeta, paginationSchema } from '../../src/lib/pagination';
import { addDays, localDateKey, localDateToInstant, startOfLocalDay } from '../../src/lib/time';
import { dateRange, dateString, decimalString, idParams, isoDate, trimmed, uuid } from '../../src/lib/schemas';
import { AppError, badRequest, conflict, forbidden, notFound, unauthorized, unprocessable } from '../../src/lib/errors';
import { createBody as saleBody } from '../../src/modules/sales/sales.schema';
import { createBody as deliveryBody } from '../../src/modules/deliveries/deliveries.schema';
import { endBody, reconcileBody, startBody, createBody as shiftBody } from '../../src/modules/shifts/shifts.schema';

describe('decimal.ts - money and litre arithmetic', () => {
  it('UT-001 roundMoney rounds HALF_UP (0.5 -> 1, 1.5 -> 2, 2.5 -> 3, 0.49 -> 0)', () => {
    expect(roundMoney(D('0.5')).toString()).toBe('1');
    expect(roundMoney(D('1.5')).toString()).toBe('2');
    expect(roundMoney(D('2.5')).toString()).toBe('3'); // banker's rounding would give 2
    expect(roundMoney(D('0.49')).toString()).toBe('0');
  });

  it('UT-002 roundLitres keeps 3 decimals and rounds half-up (1.2345 -> 1.235, 1.2344 -> 1.234)', () => {
    expect(roundLitres(D('1.2345')).toString()).toBe('1.235');
    expect(roundLitres(D('1.2344')).toString()).toBe('1.234');
    expect(roundLitres(D('7')).toString()).toBe('7');
  });

  it('UT-003 lineTotal = quantity x unit price rounded to whole RWF (12.345 x 1849.99 = 22838)', () => {
    expect(lineTotal('12.345', '1849.99').toString()).toBe('22838');
    expect(lineTotal(40, 1850).toString()).toBe('74000');
    expect(lineTotal('0.5', '1849.99').toString()).toBe('925'); // 924.995 -> 925
  });

  it('UT-004 decimal arithmetic is exact where binary floats are not (0.1 + 0.2 = 0.3)', () => {
    expect(0.1 + 0.2 === 0.3).toBe(false); // the float problem the project avoids
    expect(D('0.1').plus('0.2').eq('0.3')).toBe(true);
    expect(lineTotal('33.333', '1850').toString()).toBe('61666'); // 61666.05
  });

  it('UT-005 D() accepts numbers and numeric strings; ZERO is zero', () => {
    expect(D(5).eq(D('5'))).toBe(true);
    expect(ZERO.isZero()).toBe(true);
    expect(lineTotal(0, 1850).toString()).toBe('0');
  });
});

describe('csv.ts - RFC 4180 output with formula-injection protection', () => {
  it('UT-006 produces CRLF-terminated rows and a header row', () => {
    expect(toCsv(['a', 'b'], [[1, 'x'], [2, 'y']])).toBe('a,b\r\n1,x\r\n2,y\r\n');
    expect(toCsv(['a', 'b'], [])).toBe('a,b\r\n'); // header only
  });

  it('UT-007 quotes cells containing comma, quote or line break and doubles embedded quotes', () => {
    expect(toCsv(['h'], [['a,b']])).toBe('h\r\n"a,b"\r\n');
    expect(toCsv(['h'], [['say "hi"']])).toBe('h\r\n"say ""hi"""\r\n');
    expect(toCsv(['h'], [['line1\nline2']])).toBe('h\r\n"line1\nline2"\r\n');
  });

  it('UT-008 neutralises text starting with = + - @ (formula injection), condition TRUE/TRUE', () => {
    for (const evil of ['=1+1', '+cmd|calc', '-cmd', '@SUM(A1)']) {
      expect(toCsv(['h'], [[evil]]), evil).toBe(`h\r\n'${evil}\r\n`);
    }
  });

  it('UT-009 does not alter genuine negative / signed numbers (first condition TRUE, second FALSE)', () => {
    expect(toCsv(['h'], [[-5], ['-12.5'], ['+7']])).toBe('h\r\n-5\r\n-12.5\r\n+7\r\n');
  });

  it('UT-010 leaves ordinary text untouched (first condition FALSE)', () => {
    expect(toCsv(['h'], [['Petrol'], ['a=b']])).toBe('h\r\nPetrol\r\na=b\r\n');
  });

  it('UT-011 renders null and undefined as empty cells; numbers and booleans as text', () => {
    expect(toCsv(['a', 'b', 'c', 'd'], [[null, undefined, 3, true]])).toBe('a,b,c,d\r\n,,3,true\r\n');
  });

  it('UT-012 neutralises tab/carriage-return prefixed payloads', () => {
    expect(toCsv(['h'], [['\tcmd']])).toBe("h\r\n'\tcmd\r\n");
    expect(toCsv(['h'], [['\rcmd']])).toBe('h\r\n"\'\rcmd"\r\n');
  });
});

describe('pagination.ts', () => {
  it('UT-013 applies defaults page=1, pageSize=20', () => {
    expect(paginationSchema.parse({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('UT-014 coerces numeric strings from the query string', () => {
    expect(paginationSchema.parse({ page: '3', pageSize: '50' })).toEqual({ page: 3, pageSize: 50 });
  });

  it('UT-015 boundary values: pageSize 1 and 100 accepted; 0 and 101 rejected; page 0, 1.5 and "abc" rejected', () => {
    expect(paginationSchema.safeParse({ pageSize: 1 }).success).toBe(true);
    expect(paginationSchema.safeParse({ pageSize: 100 }).success).toBe(true);
    expect(paginationSchema.safeParse({ pageSize: 0 }).success).toBe(false);
    expect(paginationSchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(paginationSchema.safeParse({ page: 0 }).success).toBe(false);
    expect(paginationSchema.safeParse({ page: 1 }).success).toBe(true);
    expect(paginationSchema.safeParse({ page: 1.5 }).success).toBe(false);
    expect(paginationSchema.safeParse({ page: 'abc' }).success).toBe(false);
  });

  it('UT-016 pageArgs converts page/pageSize to skip/take', () => {
    expect(pageArgs({ page: 1, pageSize: 20 })).toEqual({ skip: 0, take: 20 });
    expect(pageArgs({ page: 3, pageSize: 20 })).toEqual({ skip: 40, take: 20 });
  });

  it('UT-017 pageMeta computes totalPages with ceiling and never returns 0 pages', () => {
    expect(pageMeta({ page: 1, pageSize: 20 }, 0).totalPages).toBe(1);
    expect(pageMeta({ page: 1, pageSize: 20 }, 20).totalPages).toBe(1);
    expect(pageMeta({ page: 1, pageSize: 20 }, 21).totalPages).toBe(2);
    expect(pageMeta({ page: 2, pageSize: 10 }, 35)).toEqual({ page: 2, pageSize: 10, total: 35, totalPages: 4 });
  });
});

describe('time.ts - station-local day boundaries (UTC+2)', () => {
  it('UT-018 test precondition: the test environment uses a +120 minute station offset', () => {
    expect(env.APP_UTC_OFFSET_MINUTES).toBe(120);
  });

  it('UT-019 startOfLocalDay returns local midnight, boundary at 22:00 UTC', () => {
    expect(startOfLocalDay(new Date('2026-03-10T21:59:59.999Z')).toISOString()).toBe('2026-03-09T22:00:00.000Z');
    expect(startOfLocalDay(new Date('2026-03-10T22:00:00.000Z')).toISOString()).toBe('2026-03-10T22:00:00.000Z');
    expect(startOfLocalDay(new Date('2026-03-10T00:00:00.000Z')).toISOString()).toBe('2026-03-09T22:00:00.000Z');
  });

  it('UT-020 localDateToInstant maps a local date to its start, or to the exclusive end of that day', () => {
    expect(localDateToInstant('2026-03-10').toISOString()).toBe('2026-03-09T22:00:00.000Z');
    expect(localDateToInstant('2026-03-10', true).toISOString()).toBe('2026-03-10T22:00:00.000Z');
    expect(localDateToInstant('2028-02-29').toISOString()).toBe('2028-02-28T22:00:00.000Z'); // leap day
  });

  it('UT-021 localDateKey converts an instant to the station-local YYYY-MM-DD', () => {
    expect(localDateKey(new Date('2026-03-10T21:59:59.999Z'))).toBe('2026-03-10');
    expect(localDateKey(new Date('2026-03-10T22:00:00.000Z'))).toBe('2026-03-11');
    expect(localDateKey(new Date('2026-12-31T23:30:00.000Z'))).toBe('2027-01-01');
  });

  it('UT-022 addDays adds and subtracts whole days', () => {
    expect(addDays(new Date('2026-03-10T00:00:00Z'), 1).toISOString()).toBe('2026-03-11T00:00:00.000Z');
    expect(addDays(new Date('2026-03-10T00:00:00Z'), -10).toISOString()).toBe('2026-02-28T00:00:00.000Z');
  });
});

describe('schemas.ts - shared Zod validators', () => {
  it('UT-023 decimalString accepts non-negative decimal numbers and trims whitespace', () => {
    for (const ok of ['10', '10.5', 5, '0.001', '  7 ']) expect(decimalString().safeParse(ok).success, String(ok)).toBe(true);
    expect(decimalString().parse('  7 ')).toBe('7');
    expect(decimalString().parse(5)).toBe('5');
  });

  it('UT-024 decimalString rejects negatives, text, exponent notation, empty and malformed numbers', () => {
    for (const bad of ['-1', 'abc', '1e3', '', ' ', '1,5', '.5', '5.', '1.2.3', 'NaN', 'Infinity']) {
      expect(decimalString().safeParse(bad).success, bad).toBe(false);
    }
  });

  it('UT-025 decimalString zero handling: rejected by default, accepted with allowZero', () => {
    expect(decimalString().safeParse('0').success).toBe(false);
    expect(decimalString().safeParse('0.000').success).toBe(false);
    expect(decimalString({ allowZero: true }).safeParse('0').success).toBe(true);
  });

  it('UT-026 decimalString maximum boundary (max 100: 100 ok, 100.01 rejected; default 1e11)', () => {
    const s = decimalString({ max: 100 });
    expect(s.safeParse('100').success).toBe(true);
    expect(s.safeParse('100.01').success).toBe(false);
    expect(decimalString().safeParse('100000000000').success).toBe(true);
    expect(decimalString().safeParse('100000000001').success).toBe(false);
  });

  it('UT-027 dateString accepts YYYY-MM-DD and rejects other formats', () => {
    expect(dateString.safeParse('2026-12-16').success).toBe(true);
    for (const bad of ['2026/12/16', '16-12-2026', '2026-1-5', '20261216', '', '2026-12-16T00:00:00Z']) {
      expect(dateString.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('UT-028 dateString rejects impossible calendar dates (2026-02-31, 2026-13-01, 2026-00-10)', () => {
    for (const bad of ['2026-02-31', '2026-13-01', '2026-00-10', '2026-04-31']) {
      expect(dateString.safeParse(bad).success, `${bad} is not a real calendar date`).toBe(false);
    }
  });

  it('UT-029 isoDate requires an ISO-8601 instant with an offset and returns a Date', () => {
    const d = isoDate.parse('2026-12-16T10:00:00+02:00');
    expect(d).toBeInstanceOf(Date);
    expect(d.toISOString()).toBe('2026-12-16T08:00:00.000Z');
    expect(isoDate.safeParse('2026-12-16T10:00:00Z').success).toBe(true);
    expect(isoDate.safeParse('2026-12-16T10:00:00').success).toBe(false); // no offset
    expect(isoDate.safeParse('garbage').success).toBe(false);
  });

  it('UT-030 uuid and idParams accept UUIDs only', () => {
    expect(uuid.safeParse('3b241101-e2bb-4255-8caf-4136c566a962').success).toBe(true);
    expect(uuid.safeParse('123').success).toBe(false);
    expect(idParams.safeParse({ id: 'not-a-uuid' }).success).toBe(false);
  });

  it('UT-031 trimmed(2,5) trims, then enforces length boundaries 2..5', () => {
    const t = trimmed(2, 5);
    expect(t.parse(' ab ')).toBe('ab');
    expect(t.safeParse(' a ').success).toBe(false);
    expect(t.safeParse('abcde').success).toBe(true);
    expect(t.safeParse('abcdef').success).toBe(false);
    expect(t.safeParse('').success).toBe(false);
  });

  it('UT-032 dateRange fields are optional', () => {
    expect(dateRange.safeParse({}).success).toBe(true);
    expect(dateRange.safeParse({ from: '2026-01-01', to: '2026-01-31' }).success).toBe(true);
    expect(dateRange.safeParse({ from: 'x' }).success).toBe(false);
  });
});

describe('module schemas - sales, deliveries, shifts', () => {
  const uid = '3b241101-e2bb-4255-8caf-4136c566a962';
  const sale = { pumpId: uid, quantityLitres: '10', paymentMethod: 'CASH' };

  it('UT-033 sale schema accepts a minimal valid sale and all three payment methods', () => {
    expect(saleBody.safeParse(sale).success).toBe(true);
    for (const paymentMethod of ['CASH', 'MOBILE_MONEY', 'CARD']) expect(saleBody.safeParse({ ...sale, paymentMethod }).success).toBe(true);
    expect(saleBody.safeParse({ ...sale, paymentMethod: 'BITCOIN' }).success).toBe(false);
  });

  it('UT-034 sale schema is strict: price, total, shift and attendant fields are rejected', () => {
    for (const extra of [{ totalAmount: 1 }, { unitPrice: 1 }, { shiftId: uid }, { attendantId: uid }]) {
      expect(saleBody.safeParse({ ...sale, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it('UT-035 sale quantity boundaries: max 3 decimals, upper limit 100000 litres', () => {
    expect(saleBody.safeParse({ ...sale, quantityLitres: '1.234' }).success).toBe(true);
    expect(saleBody.safeParse({ ...sale, quantityLitres: '1.2345' }).success).toBe(false);
    expect(saleBody.safeParse({ ...sale, quantityLitres: '100000' }).success).toBe(true);
    expect(saleBody.safeParse({ ...sale, quantityLitres: '100000.001' }).success).toBe(false);
    expect(saleBody.safeParse({ ...sale, quantityLitres: '0' }).success).toBe(false);
  });

  it('UT-036 idempotencyKey length boundary: 7 rejected, 8 accepted, 101 rejected', () => {
    expect(saleBody.safeParse({ ...sale, idempotencyKey: 'a'.repeat(7) }).success).toBe(false);
    expect(saleBody.safeParse({ ...sale, idempotencyKey: 'a'.repeat(8) }).success).toBe(true);
    expect(saleBody.safeParse({ ...sale, idempotencyKey: 'a'.repeat(100) }).success).toBe(true);
    expect(saleBody.safeParse({ ...sale, idempotencyKey: 'a'.repeat(101) }).success).toBe(false);
  });

  it('UT-037 delivery schema: quantity must be positive, unit cost may be zero, invoice 1..60 chars', () => {
    const d = { supplierId: uid, tankId: uid, fuelTypeId: uid, quantityLitres: '100', unitCost: '1200', invoiceReference: 'INV-1', deliveredAt: '2026-12-01T08:00:00Z' };
    expect(deliveryBody.safeParse(d).success).toBe(true);
    expect(deliveryBody.safeParse({ ...d, quantityLitres: '0' }).success).toBe(false);
    expect(deliveryBody.safeParse({ ...d, unitCost: '0' }).success).toBe(true);
    expect(deliveryBody.safeParse({ ...d, invoiceReference: '   ' }).success).toBe(false);
    expect(deliveryBody.safeParse({ ...d, invoiceReference: 'x'.repeat(60) }).success).toBe(true);
    expect(deliveryBody.safeParse({ ...d, invoiceReference: 'x'.repeat(61) }).success).toBe(false);
  });

  it('UT-038 shift schemas: meter readings may be 0 but not negative; note limited to 1000 characters', () => {
    expect(startBody.safeParse({ openingMeterReading: '0' }).success).toBe(true);
    expect(startBody.safeParse({ openingMeterReading: '-1' }).success).toBe(false);
    expect(endBody.safeParse({ closingMeterReading: '125600.5' }).success).toBe(true);
    expect(endBody.safeParse({}).success).toBe(false);
    expect(reconcileBody.safeParse({}).success).toBe(true);
    expect(reconcileBody.safeParse({ note: 'n'.repeat(1000) }).success).toBe(true);
    expect(reconcileBody.safeParse({ note: 'n'.repeat(1001) }).success).toBe(false);
  });

  it('UT-039 shift creation schema needs an attendant id and two ISO instants', () => {
    const ok = { attendantId: uid, scheduledStartAt: '2026-12-16T06:00:00Z', scheduledEndAt: '2026-12-16T14:00:00Z' };
    expect(shiftBody.safeParse(ok).success).toBe(true);
    expect(shiftBody.safeParse({ ...ok, attendantId: 'x' }).success).toBe(false);
    expect(shiftBody.safeParse({ ...ok, scheduledEndAt: 'tomorrow' }).success).toBe(false);
  });
});

describe('errors.ts - application error factories', () => {
  it('UT-040 each factory sets the documented HTTP status and error code', () => {
    const cases: [AppError, number, string][] = [
      [badRequest('x'), 400, 'BAD_REQUEST'],
      [unauthorized(), 401, 'UNAUTHORIZED'],
      [forbidden(), 403, 'FORBIDDEN'],
      [notFound('Sale'), 404, 'NOT_FOUND'],
      [conflict('x'), 409, 'CONFLICT'],
      [unprocessable('x'), 422, 'UNPROCESSABLE'],
    ];
    for (const [e, status, code] of cases) {
      expect(e).toBeInstanceOf(AppError);
      expect(e).toBeInstanceOf(Error);
      expect([e.status, e.code]).toEqual([status, code]);
    }
  });

  it('UT-041 notFound builds a readable message and custom codes/details are preserved', () => {
    expect(notFound('Sale').message).toBe('Sale not found');
    expect(notFound().message).toBe('Resource not found');
    const e = unprocessable('no stock', 'INSUFFICIENT_STOCK', { availableLitres: '3' });
    expect([e.code, e.details]).toEqual(['INSUFFICIENT_STOCK', { availableLitres: '3' }]);
    expect(conflict('dup', 'DUPLICATE_INVOICE').code).toBe('DUPLICATE_INVOICE');
  });
});

// keep a reference so the Prisma import is used for type-level Decimal checks
void Prisma;
