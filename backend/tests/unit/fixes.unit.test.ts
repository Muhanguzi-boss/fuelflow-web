/**
 * UNIT TESTS added in test cycle 2 for the code changed to fix defects DEF-001 .. DEF-004
 * (calendar-date validation, 413 handling, decimal-scale validation). IDs UT-067 .. UT-071.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dateString, decimalString } from '../../src/lib/schemas';
import { errorHandler } from '../../src/middleware/errorHandler';
import { createBody as deliveryBody } from '../../src/modules/deliveries/deliveries.schema';
import { endBody, startBody } from '../../src/modules/shifts/shifts.schema';

afterEach(() => vi.restoreAllMocks());

describe('decimalString maxDecimals option (DEF-003, DEF-004)', () => {
  it('UT-067 boundary: with maxDecimals 2, "10", "10.5" and "10.25" are accepted and "10.255" is rejected; no limit when the option is absent', () => {
    const price = decimalString({ maxDecimals: 2 });
    for (const ok of ['10', '10.5', '10.25', 10.5]) expect(price.safeParse(ok).success, String(ok)).toBe(true);
    for (const bad of ['10.255', '0.001', '1850.555']) expect(price.safeParse(bad).success, bad).toBe(false);
    expect(decimalString().safeParse('10.123456').success).toBe(true);
    expect(decimalString({ maxDecimals: 0 }).safeParse('5.1').success).toBe(false);
    expect(decimalString({ maxDecimals: 0 }).safeParse('5').success).toBe(true);
  });

  it('UT-068 the error message names the limit so the user knows how to correct the field', () => {
    const r = decimalString({ maxDecimals: 3 }).safeParse('1.2345');
    expect(r.success).toBe(false);
    expect(JSON.stringify((r as { error: unknown }).error)).toContain('At most 3 decimal places');
  });

  it('UT-069 delivery and shift schemas now enforce the database scale (litres 3 dp, unit cost 2 dp, meter 3 dp)', () => {
    const uid = '3b241101-e2bb-4255-8caf-4136c566a962';
    const d = { supplierId: uid, tankId: uid, fuelTypeId: uid, quantityLitres: '100.001', unitCost: '1499.99', invoiceReference: 'A', deliveredAt: '2026-12-01T08:00:00Z' };
    expect(deliveryBody.safeParse(d).success).toBe(true);
    expect(deliveryBody.safeParse({ ...d, quantityLitres: '100.0001' }).success).toBe(false);
    expect(deliveryBody.safeParse({ ...d, unitCost: '1499.999' }).success).toBe(false);
    expect(startBody.safeParse({ openingMeterReading: '1000.123' }).success).toBe(true);
    expect(startBody.safeParse({ openingMeterReading: '1000.1234' }).success).toBe(false);
    expect(endBody.safeParse({ closingMeterReading: '1000.1234' }).success).toBe(false);
  });
});

describe('dateString calendar validation (DEF-001)', () => {
  it('UT-070 leap-year and month-length rules: 2000-02-29, 2028-02-29, 2026-04-30 valid; 2026-02-29, 2100-02-29, 2026-04-31, 2026-02-31 invalid', () => {
    for (const ok of ['2000-02-29', '2028-02-29', '2026-04-30', '2026-12-31', '2026-01-01']) expect(dateString.safeParse(ok).success, ok).toBe(true);
    for (const bad of ['2026-02-29', '2100-02-29', '2026-04-31', '2026-02-31', '2026-13-01', '2026-00-10', '2026-01-00']) {
      expect(dateString.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe('errorHandler payload-too-large (DEF-002)', () => {
  it('UT-071 body-parser "entity.too.large" -> 413 PAYLOAD_TOO_LARGE (client error, nothing logged as a server fault)', () => {
    const res = { statusCode: 0, body: undefined as unknown, status(c: number) { res.statusCode = c; return res; }, json(b: unknown) { res.body = b; return res; } };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    errorHandler(Object.assign(new Error('request entity too large'), { type: 'entity.too.large', status: 413 }), {} as never, res as never, vi.fn());
    expect(res.statusCode).toBe(413);
    expect((res.body as { error: { code: string } }).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(spy).not.toHaveBeenCalled();
  });
});
