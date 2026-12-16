/**
 * FUNCTIONAL TESTS added in test cycle 2 to verify the corrections of DEF-001 .. DEF-004 at API level, including boundaries
 * and checks that valid values still work (no over-correction). IDs FT-115 .. FT-118.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { activeShift, api, auth, prisma, resetDb, sell, station } from '../helpers';

beforeEach(resetDb);

const get = (path: string, token: string) => api().get(path).set(auth(token));
const post = (path: string, token: string, body: unknown) => api().post(path).set(auth(token)).send(body as object);
const patch = (path: string, token: string, body: unknown) => api().patch(path).set(auth(token)).send(body as object);

describe('corrections verified through the API', () => {
  it('FT-115 prices: 2 decimals are stored exactly, 3 decimals are rejected on create and update (DEF-003)', async () => {
    const s = await station();
    const ok = await post('/api/fuel-types', s.owner.token, { name: 'Premium', code: 'PRM', currentUnitPrice: '1850.55' });
    expect([ok.status, ok.body.data.currentUnitPrice]).toEqual([201, '1850.55']);
    const bad = await post('/api/fuel-types', s.owner.token, { name: 'Precise', code: 'PRC', currentUnitPrice: '1850.555' });
    expect([bad.status, bad.body.error.details[0].field]).toEqual([400, 'currentUnitPrice']);
    expect((await patch(`/api/fuel-types/${s.petrol.id}`, s.manager.token, { currentUnitPrice: '1900.001' })).status).toBe(400);
    expect((await get(`/api/fuel-types?active=true`, s.manager.token)).body.data.find((f: { id: string }) => f.id === s.petrol.id).currentUnitPrice).toBe('1850'); // unchanged
  });

  it('FT-116 litres and meters: 3 decimals accepted exactly, 4 decimals rejected for tanks, deliveries and shift meters (DEF-004)', async () => {
    const s = await station();
    const tank = (over: object) => post('/api/tanks', s.owner.token, { name: `T${Math.random().toString(36).slice(2, 7)}`, fuelTypeId: s.diesel.id, capacityLitres: '2000.125', currentQuantityLitres: '10.5', lowStockThresholdLitres: '5', ...over });
    const good = await tank({});
    expect([good.status, good.body.data.capacityLitres]).toEqual([201, '2000.125']);
    for (const field of ['capacityLitres', 'currentQuantityLitres', 'lowStockThresholdLitres']) expect((await tank({ [field]: '1000.1234' })).status, field).toBe(400);

    const delivery = (quantityLitres: string, unitCost: string, inv: string) =>
      post('/api/deliveries', s.manager.token, { supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres, unitCost, invoiceReference: inv, deliveredAt: new Date(Date.now() - 1000).toISOString() });
    expect((await delivery('10.0001', '1000', 'P-1')).status).toBe(400);
    expect((await delivery('10', '1000.001', 'P-2')).status).toBe(400);
    expect((await delivery('10.001', '1000.5', 'P-3')).status).toBe(201);

    const shift = await prisma.shift.create({ data: { attendantId: s.attendant.user.id, assignedByUserId: s.manager.user.id, scheduledStartAt: new Date(), scheduledEndAt: new Date(Date.now() + 3_600_000) } });
    expect((await post(`/api/shifts/${shift.id}/start`, s.attendant.token, { openingMeterReading: '100.0001' })).status).toBe(400);
    expect((await post(`/api/shifts/${shift.id}/start`, s.attendant.token, { openingMeterReading: '100.001' })).body.data.openingMeterReading).toBe('100.001');
  });

  it('FT-117 impossible calendar dates are rejected (400, field "from"/"to") on every date filter, while real dates incl. 29 February 2028 work (DEF-001)', async () => {
    const s = await station();
    const urls = ['/api/sales', '/api/deliveries', '/api/shifts', '/api/reports/sales', '/api/reports/sales/summary', '/api/reports/sales/export', '/api/reports/deliveries', '/api/reports/shifts'];
    for (const u of urls) {
      for (const [param, value] of [['from', '2026-02-31'], ['to', '2026-13-01'], ['from', '2026-04-31'], ['to', '2027-02-29']]) {
        const r = await get(`${u}?${param}=${value}`, s.owner.token);
        expect([r.status, u, param, value]).toEqual([400, u, param, value]);
      }
      expect((await get(`${u}?from=2028-02-29&to=2028-03-01`, s.owner.token)).status, u).toBe(200);
    }
    const r = await get('/api/sales?from=2026-02-31', s.owner.token);
    expect(r.body.error.details[0]).toMatchObject({ field: 'from', message: 'Not a valid calendar date' });
  });

  it('FT-118 an oversized body is refused with 413 PAYLOAD_TOO_LARGE on every JSON endpoint, a body just under the limit is still processed, and the server stays healthy (DEF-002)', async () => {
    const s = await station();
    await activeShift(s);
    const big = 'x'.repeat(150_000);
    for (const [path, token] of [['/api/auth/login', ''], ['/api/sales', s.attendant.token], ['/api/staff', s.owner.token], ['/api/suppliers', s.manager.token]] as const) {
      const r = await api().post(path).set(token ? auth(token) : {}).send({ note: big });
      expect([r.status, r.body.error.code, path]).toEqual([413, 'PAYLOAD_TOO_LARGE', path]);
    }
    const nearLimit = await api().post('/api/auth/login').send({ identifier: 'a', password: 'p'.repeat(90_000) }); // < 100 KB
    expect(nearLimit.status).toBe(400); // processed (validation error: password too long), not refused as too large
    expect(nearLimit.body.error.code).toBe('VALIDATION_ERROR');
    expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 1 })).status).toBe(201); // still serving
  });
});
