/**
 * FUNCTIONAL TESTS (black-box) - staff, dashboard, deliveries, shifts, sales boundaries and request robustness.
 * Techniques: EP, BVA, decision table, state-based checks, error guessing.
 * IDs continue from master-data.test.ts (FT-053 .. FT-083).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { activeShift, api, auth, D, makeUser, PASSWORD, prisma, resetDb, sell, station } from '../helpers';
import { localDateKey } from '../../src/lib/time';

beforeEach(resetDb);

const post = (path: string, token: string, body: unknown) => api().post(path).set(auth(token)).send(body as object);
const patch = (path: string, token: string, body: unknown) => api().patch(path).set(auth(token)).send(body as object);
const get = (path: string, token: string) => api().get(path).set(auth(token));
const code = (r: { body: { error?: { code: string } } }) => r.body.error?.code;
const HOUR = 3_600_000;

describe('staff accounts (FF-FR-003, FF-FR-015, FF-FR-016, FF-FR-019)', () => {
  const body = (over: Record<string, unknown> = {}) => ({
    fullName: 'New Person', username: 'new.person', email: 'new.person@test.dev', password: 'Abcdef12', role: 'ATTENDANT', ...over,
  });

  it('FT-084 password rules: 7 chars rejected, 8 accepted, letters-only and digits-only rejected', async () => {
    const s = await station();
    expect((await post('/api/staff', s.owner.token, body({ password: 'Abcde12' }))).status).toBe(400);
    expect((await post('/api/staff', s.owner.token, body({ password: 'abcdefgh' }))).status).toBe(400);
    expect((await post('/api/staff', s.owner.token, body({ password: '12345678' }))).status).toBe(400);
    expect((await post('/api/staff', s.owner.token, body({ password: 'Abcdef12' }))).status).toBe(201);
  });

  it('FT-085 username/e-mail/role rules: short or illegal username, bad e-mail and unknown role are rejected; username is lower-cased', async () => {
    const s = await station();
    for (const bad of [{ username: 'ab' }, { username: 'bad name' }, { username: 'bad@name' }, { email: 'nope' }, { role: 'ADMIN' }, { fullName: 'X' }]) {
      expect((await post('/api/staff', s.owner.token, body(bad))).status, JSON.stringify(bad)).toBe(400);
    }
    const ok = await post('/api/staff', s.owner.token, body({ username: 'MiXeD.Case', email: 'Mixed@Test.DEV' }));
    expect([ok.status, ok.body.data.username, ok.body.data.email]).toEqual([201, 'mixed.case', 'mixed@test.dev']);
  });

  it('FT-086 the owner can filter staff by role, active status and free-text search; active accounts are listed first', async () => {
    const s = await station();
    await prisma.user.update({ where: { id: s.attendant2.user.id }, data: { isActive: false } });
    const names = (r: { body: { data: { fullName: string }[] } }) => r.body.data.map((u) => u.fullName);
    expect((await get('/api/staff?role=ATTENDANT', s.owner.token)).body.data).toHaveLength(2);
    expect((await get('/api/staff?active=false', s.owner.token)).body.data).toHaveLength(1);
    expect(names(await get(`/api/staff?search=${encodeURIComponent(s.manager.user.fullName.toLowerCase())}`, s.owner.token))).toEqual([s.manager.user.fullName]);
    const all = (await get('/api/staff', s.owner.token)).body.data as { isActive: boolean }[];
    expect(all.map((u) => u.isActive)).toEqual([true, true, true, false]);
    expect((await get('/api/staff?role=ADMIN', s.owner.token)).status).toBe(400);
  });

  it('FT-087 a role change or password reset ends the user\'s old sessions; the new password works and the old one does not', async () => {
    const s = await station();
    const u = await makeUser('ATTENDANT');
    expect((await get('/api/auth/me', u.token)).status).toBe(200);
    expect((await patch(`/api/staff/${u.user.id}`, s.owner.token, { password: 'Newpass99' })).status).toBe(200);
    expect((await get('/api/auth/me', u.token)).status).toBe(401); // old token dead
    const login = (password: string) => api().post('/api/auth/login').send({ identifier: u.user.username, password });
    expect((await login('Newpass99')).status).toBe(200);
    expect((await login(PASSWORD)).status).toBe(401);

    const fresh = (await login('Newpass99')).body.data.token as string;
    expect((await patch(`/api/staff/${u.user.id}`, s.owner.token, { role: 'MANAGER' })).body.data.role).toBe('MANAGER');
    expect((await get('/api/auth/me', fresh)).status).toBe(401); // role change also revokes tokens
  });

  it('FT-088 an attendant with an ACTIVE shift cannot be deactivated (422); after the shift is closed they can', async () => {
    const s = await station();
    const shift = await activeShift(s);
    const blocked = await patch(`/api/staff/${s.attendant.user.id}`, s.owner.token, { isActive: false });
    expect([blocked.status, code(blocked)]).toEqual([422, 'ACTIVE_SHIFT']);
    await prisma.shift.update({ where: { id: shift.id }, data: { status: 'CLOSED' } });
    expect((await patch(`/api/staff/${s.attendant.user.id}`, s.owner.token, { isActive: false })).body.data.isActive).toBe(false);
  });

  it('FT-089 a deactivated account can be reactivated and signs in again (FF-FR-003)', async () => {
    const s = await station();
    await patch(`/api/staff/${s.attendant.user.id}`, s.owner.token, { isActive: false });
    const login = () => api().post('/api/auth/login').send({ identifier: s.attendant.user.username, password: PASSWORD });
    expect((await login()).status).toBe(403);
    expect((await patch(`/api/staff/${s.attendant.user.id}`, s.owner.token, { isActive: true })).body.data.isActive).toBe(true);
    expect((await login()).status).toBe(200);
  });

  it('FT-090 duplicate username/e-mail on update -> 409; empty body -> 400; unknown id -> 404', async () => {
    const s = await station();
    expect(code(await patch(`/api/staff/${s.attendant.user.id}`, s.owner.token, { username: s.manager.user.username }))).toBe('DUPLICATE');
    expect(code(await patch(`/api/staff/${s.attendant.user.id}`, s.owner.token, { email: s.manager.user.email }))).toBe('DUPLICATE');
    expect((await patch(`/api/staff/${s.attendant.user.id}`, s.owner.token, {})).status).toBe(400);
    expect((await patch('/api/staff/3b241101-e2bb-4255-8caf-4136c566a962', s.owner.token, { fullName: 'Nobody' })).status).toBe(404);
  });
});

describe('dashboard (FF-FR-009 .. FF-FR-013)', () => {
  it('FT-091 owner/manager summary contains inventory, low-stock tanks, pump counts, active shifts and recent deliveries', async () => {
    const s = await station({ qty: 50, threshold: 100 }); // already low
    await activeShift(s);
    await prisma.pump.create({ data: { pumpNumber: 2, tankId: s.tank.id, fuelTypeId: s.petrol.id, status: 'OUT_OF_SERVICE' } });
    const d = (await get('/api/dashboard/summary', s.manager.token)).body.data;
    expect(d.role).toBe('MANAGER');
    expect(d.pumps).toEqual({ active: 1, outOfService: 1 });
    expect(d.activeShifts).toHaveLength(1);
    expect(d.lowStockTanks).toHaveLength(1);
    expect(d.lowStockTanks[0]).toMatchObject({ name: 'Tank A', stockStatus: 'LOW_STOCK' });
    expect(d.inventoryByFuelType[0]).toMatchObject({ code: 'PET', quantityLitres: '50' });
    expect(d.today).toMatchObject({ revenue: '0', litres: '0', salesCount: 0 });
  });

  it('FT-092 attendant summary is limited to the attendant\'s own figures and contains no station-wide inventory', async () => {
    const s = await station();
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });
    const d = (await get('/api/dashboard/summary', s.attendant.token)).body.data;
    expect(d.today).toMatchObject({ revenue: '18500', litres: '10', salesCount: 1 });
    expect(d.activeShift).toMatchObject({ amount: '18500' });
    expect(d.inventoryByFuelType).toBeUndefined();
    expect(d.lowStockTanks).toBeUndefined();
  });

  it('FT-093 the sales chart returns 7 consecutive zero-filled local days ending today, including today\'s sale', async () => {
    const s = await station();
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 4 });
    const chart = (await get('/api/dashboard/sales-chart', s.owner.token)).body.data as { date: string; revenue: string; sales: number }[];
    expect(chart).toHaveLength(7);
    const dates = chart.map((c) => c.date);
    expect([...dates].sort()).toEqual(dates);
    expect(chart.slice(0, 6).every((c) => c.revenue === '0' && c.sales === 0)).toBe(true);
    expect(chart[6]).toMatchObject({ revenue: '7400', sales: 1 });
  });

  it('FT-094 dashboard endpoints require authentication', async () => {
    expect((await api().get('/api/dashboard/summary')).status).toBe(401);
    expect((await api().get('/api/dashboard/sales-chart')).status).toBe(401);
  });
});

describe('deliveries - boundaries (FF-FR-030 .. FF-FR-035)', () => {
  const delivery = (s: Awaited<ReturnType<typeof station>>, over: Record<string, unknown> = {}) => ({
    supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: 100, unitCost: 1500,
    invoiceReference: `INV-${Math.random().toString(36).slice(2, 8)}`, deliveredAt: new Date(Date.now() - 60_000).toISOString(), ...over,
  });

  it('FT-095 capacity boundary: filling exactly to capacity is accepted; one more millilitre is rejected', async () => {
    const s = await station({ qty: 500, capacity: 1000 });
    const over = await post('/api/deliveries', s.manager.token, delivery(s, { quantityLitres: '500.001' }));
    expect([over.status, code(over)]).toEqual([422, 'CAPACITY_EXCEEDED']);
    const exact = await post('/api/deliveries', s.manager.token, delivery(s, { quantityLitres: 500 }));
    expect(exact.status).toBe(201);
    expect((await get(`/api/tanks/${s.tank.id}`, s.manager.token)).body.data).toMatchObject({ currentQuantityLitres: '1000', fillPercent: 100 });
  });

  it('FT-096 quantity must be positive (0, negative and text rejected); unit cost may be zero but not negative', async () => {
    const s = await station();
    for (const q of [0, -5, 'abc', '']) expect((await post('/api/deliveries', s.manager.token, delivery(s, { quantityLitres: q }))).status, String(q)).toBe(400);
    expect((await post('/api/deliveries', s.manager.token, delivery(s, { unitCost: 0 }))).status).toBe(201);
    expect((await post('/api/deliveries', s.manager.token, delivery(s, { unitCost: -1 }))).status).toBe(400);
  });

  it('FT-097 a delivery dated in the future is rejected; one from a few minutes ago is accepted', async () => {
    const s = await station();
    const future = await post('/api/deliveries', s.manager.token, delivery(s, { deliveredAt: new Date(Date.now() + 24 * HOUR).toISOString() }));
    expect([future.status, code(future)]).toEqual([422, 'INVALID_DATE']);
    expect((await post('/api/deliveries', s.manager.token, delivery(s))).status).toBe(201);
  });

  it('FT-098 a delivery from a deactivated supplier or to an inactive tank is rejected (422)', async () => {
    const s = await station();
    await prisma.supplier.update({ where: { id: s.supplier.id }, data: { isActive: false } });
    expect(code(await post('/api/deliveries', s.manager.token, delivery(s)))).toBe('INVALID_SUPPLIER');
    await prisma.supplier.update({ where: { id: s.supplier.id }, data: { isActive: true } });
    await prisma.fuelTank.update({ where: { id: s.tank.id }, data: { isActive: false } });
    expect(code(await post('/api/deliveries', s.manager.token, delivery(s)))).toBe('INVALID_TANK');
  });

  it('FT-099 the delivery cost is quantity x unit cost, rounded to whole RWF, and the same invoice may be used by another supplier', async () => {
    const s = await station();
    const r = await post('/api/deliveries', s.manager.token, delivery(s, { quantityLitres: '123.456', unitCost: '1499.99', invoiceReference: 'SAME-1' }));
    expect(r.body.data.totalCost).toBe('185183'); // 123.456 x 1499.99 = 185182.76544 -> 185183
    const other = await prisma.supplier.create({ data: { name: 'Second Supplier', phone: '0788111111' } });
    expect((await post('/api/deliveries', s.manager.token, delivery(s, { supplierId: other.id, invoiceReference: 'SAME-1' }))).status).toBe(201);
    expect(code(await post('/api/deliveries', s.manager.token, delivery(s, { invoiceReference: 'SAME-1' })))).toBe('DUPLICATE_INVOICE');
  });

  it('FT-100 delivery detail: found by id; unknown -> 404; malformed -> 400', async () => {
    const s = await station();
    const id = (await post('/api/deliveries', s.manager.token, delivery(s))).body.data.id;
    expect((await get(`/api/deliveries/${id}`, s.owner.token)).body.data.id).toBe(id);
    expect((await get('/api/deliveries/3b241101-e2bb-4255-8caf-4136c566a962', s.owner.token)).status).toBe(404);
    expect((await get('/api/deliveries/xyz', s.owner.token)).status).toBe(400);
  });
});

describe('shifts - boundaries (FF-FR-049 .. FF-FR-056)', () => {
  const create = (s: Awaited<ReturnType<typeof station>>, fromH: number, toH: number, who = s.attendant.user.id) => {
    const base = Date.now(); // one timestamp: two Date.now() calls could differ by 1 ms and break the exact 16 h boundary
    return post('/api/shifts', s.manager.token, {
      attendantId: who,
      scheduledStartAt: new Date(base + fromH * HOUR).toISOString(),
      scheduledEndAt: new Date(base + toH * HOUR).toISOString(),
    });
  };

  it('FT-101 maximum shift length: 16 h accepted, 16 h 1 min rejected; zero-length and reversed windows rejected', async () => {
    const s = await station();
    expect((await create(s, 100, 116)).status).toBe(201);
    expect(code(await create(s, 200, 216 + 1 / 60))).toBe('INVALID_WINDOW');
    expect(code(await create(s, 300, 300))).toBe('INVALID_WINDOW');
    expect(code(await create(s, 310, 300))).toBe('INVALID_WINDOW');
  });

  it('FT-102 meter reading boundary: closing equal to opening is accepted (0 L); 0.001 below is rejected', async () => {
    const s = await station();
    const id = (await create(s, 0, 8)).body.data.id;
    await post(`/api/shifts/${id}/start`, s.attendant.token, { openingMeterReading: '1000.5' });
    const below = await post(`/api/shifts/${id}/end`, s.attendant.token, { closingMeterReading: '1000.499' });
    expect([below.status, code(below)]).toEqual([422, 'INVALID_METER_READING']);
    const equal = await post(`/api/shifts/${id}/end`, s.attendant.token, { closingMeterReading: '1000.5' });
    expect([equal.status, equal.body.data.status, equal.body.data.meterLitres]).toEqual([200, 'CLOSED', '0']);
  });

  it('FT-103 a reconciliation with no discrepancy needs no note and records the reviewer', async () => {
    const s = await station();
    const id = (await create(s, 0, 8)).body.data.id;
    await post(`/api/shifts/${id}/start`, s.attendant.token, { openingMeterReading: 100 });
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 12 });
    await post(`/api/shifts/${id}/end`, s.attendant.token, { closingMeterReading: 112 });
    const r = await post(`/api/shifts/${id}/reconcile`, s.manager.token, {});
    expect(r.status).toBe(200);
    expect(r.body.data.reconciliation).toMatchObject({ litresDiscrepancy: '0', reconciledBy: { id: s.manager.user.id } });
  });

  it('FT-104 the shift list filters by status and attendant, paginates, and attendants only ever see their own shifts', async () => {
    const s = await station();
    await create(s, 0, 8);
    await create(s, 20, 28);
    await create(s, 0, 8, s.attendant2.user.id);
    expect((await get('/api/shifts?status=SCHEDULED', s.manager.token)).body.meta.total).toBe(3);
    expect((await get(`/api/shifts?attendantId=${s.attendant.user.id}`, s.manager.token)).body.meta.total).toBe(2);
    const page = await get('/api/shifts?pageSize=1&page=2', s.manager.token);
    expect([page.body.data.length, page.body.meta.totalPages]).toEqual([1, 3]);
    const own = await get(`/api/shifts?attendantId=${s.attendant2.user.id}`, s.attendant.token); // filter must be ignored
    expect(own.body.data.every((x: { attendantId: string }) => x.attendantId === s.attendant.user.id)).toBe(true);
    expect((await get('/api/shifts?status=BOGUS', s.manager.token)).status).toBe(400);
  });

  it('FT-105 only managers/owners may cancel a SCHEDULED shift; attendants get 403', async () => {
    const s = await station();
    const id = (await create(s, 0, 8)).body.data.id;
    expect((await post(`/api/shifts/${id}/cancel`, s.attendant.token, {})).status).toBe(403);
    expect((await post(`/api/shifts/${id}/cancel`, s.owner.token, {})).body.data.status).toBe('CANCELLED');
  });
});

describe('sales - boundaries and decision table (FF-FR-037 .. FF-FR-046)', () => {
  it('FT-106 quantity boundaries: 0.001 L accepted; 4 decimals rejected; exactly the available stock accepted; +0.001 rejected', async () => {
    const s = await station({ qty: 10 });
    await activeShift(s);
    const tiny = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: '0.001' });
    expect([tiny.status, tiny.body.data.totalAmount]).toEqual([201, '2']); // 1.85 -> 2
    expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: '1.0001' })).status).toBe(400);
    const tooMuch = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: '9.999' }); // 9.999 available -> exact
    expect(tooMuch.status).toBe(201);
    const empty = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: '0.001' });
    expect([empty.status, code(empty)]).toEqual([422, 'INSUFFICIENT_STOCK']);
    expect(D((await prisma.fuelTank.findUniqueOrThrow({ where: { id: s.tank.id } })).currentQuantityLitres).isZero()).toBe(true);
  });

  it('FT-107 decision table: every combination of shift/pump/tank/fuel-type/stock state gives its documented outcome', async () => {
    const s = await station({ qty: 100 });
    const set = {
      pump: (status: 'ACTIVE' | 'OUT_OF_SERVICE') => prisma.pump.update({ where: { id: s.pump.id }, data: { status } }),
      tank: (isActive: boolean) => prisma.fuelTank.update({ where: { id: s.tank.id }, data: { isActive } }),
      fuel: (isActive: boolean) => prisma.fuelType.update({ where: { id: s.petrol.id }, data: { isActive } }),
    };
    const attempt = (qty = 1, pumpId = s.pump.id) => sell(s.attendant.token, { pumpId, quantityLitres: qty });
    const outcome = async (r: ReturnType<typeof attempt>) => { const x = await r; return x.status === 201 ? 'OK' : code(x); };

    expect(await outcome(attempt())).toBe('NO_ACTIVE_SHIFT'); // R1: no shift
    await activeShift(s);
    expect(await outcome(attempt())).toBe('OK'); // R2: everything valid
    await set.pump('OUT_OF_SERVICE');
    expect(await outcome(attempt())).toBe('PUMP_OUT_OF_SERVICE'); // R3
    await set.pump('ACTIVE');
    await set.tank(false);
    expect(await outcome(attempt())).toBe('TANK_INACTIVE'); // R4
    await set.tank(true);
    await set.fuel(false);
    expect(await outcome(attempt())).toBe('FUEL_TYPE_INACTIVE'); // R5
    await set.fuel(true);
    expect(await outcome(attempt(500))).toBe('INSUFFICIENT_STOCK'); // R6
    expect(await outcome(attempt(1, '3b241101-e2bb-4255-8caf-4136c566a962'))).toBe('INVALID_PUMP'); // R7
    expect(await outcome(attempt())).toBe('OK'); // R8: back to normal after all states restored
  });

  it('FT-108 sales list: a page beyond the last returns no rows but correct meta; unknown payment method is rejected', async () => {
    const s = await station();
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 5 });
    const far = await get('/api/sales?page=99&pageSize=10', s.owner.token);
    expect([far.body.data.length, far.body.meta.total, far.body.meta.page]).toEqual([0, 1, 99]);
    expect((await get('/api/sales?paymentMethod=CHEQUE', s.owner.token)).status).toBe(400);
  });

  it('FT-109 sale filters: by pump, fuel type, payment method and a date range combine (logical AND)', async () => {
    const s = await station();
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 5, paymentMethod: 'CASH' });
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 6, paymentMethod: 'CARD' });
    const today = localDateKey(new Date()); // filters use station-local days
    const q = (extra: string) => get(`/api/sales?${extra}`, s.manager.token);
    expect((await q(`pumpId=${s.pump.id}&paymentMethod=CARD`)).body.meta.total).toBe(1);
    expect((await q(`fuelTypeId=${s.diesel.id}`)).body.meta.total).toBe(0);
    expect((await q(`from=${today}&to=${today}&paymentMethod=CASH`)).body.meta.total).toBe(1);
    expect((await q('from=2000-01-01&to=2000-01-02')).body.meta.total).toBe(0);
  });

  it('FT-110 an impossible calendar date in a filter (2026-02-31) is rejected with 400 instead of being shifted to 3 March', async () => {
    const s = await station();
    const r = await get('/api/sales?from=2026-02-31', s.owner.token);
    expect(r.status, 'invalid calendar date accepted').toBe(400);
  });
});

describe('request handling robustness (FF-NFR-012)', () => {
  it('FT-111 malformed JSON -> 400 BAD_JSON; unknown route -> 404 JSON; wrong HTTP method -> 404 JSON', async () => {
    const s = await station();
    const bad = await api().post('/api/auth/login').set('Content-Type', 'application/json').send('{"identifier": "x", ');
    expect([bad.status, code(bad)]).toEqual([400, 'BAD_JSON']);
    const unknown = await get('/api/does-not-exist', s.owner.token);
    expect([unknown.status, code(unknown)]).toEqual([404, 'NOT_FOUND']);
    expect((await api().delete('/api/sales/3b241101-e2bb-4255-8caf-4136c566a962').set(auth(s.owner.token))).status).toBe(404); // no DELETE route for sales
  });

  it('FT-112 a request body over the 100 KB limit is refused with 413 (client error), not a 500 server error', async () => {
    const r = await api().post('/api/auth/login').send({ identifier: 'x', password: 'y'.repeat(200_000) });
    expect(r.status, `body: ${JSON.stringify(r.body)}`).toBe(413);
  });

  it('FT-113 a JSON array, string or null body is rejected with a 400 (never a 500)', async () => {
    for (const payload of ['[]', '"text"', 'null', '123']) {
      const r = await api().post('/api/auth/login').set('Content-Type', 'application/json').send(payload);
      expect(r.status, payload).toBe(400);
    }
  });

  it('FT-114 confirmed sales cannot be deleted or edited through the API (no DELETE/PUT/PATCH routes)', async () => {
    const s = await station();
    await activeShift(s);
    const id = (await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 5 })).body.data.id;
    for (const method of ['delete', 'put', 'patch'] as const) {
      const r = await api()[method](`/api/sales/${id}`).set(auth(s.owner.token)).send({});
      expect(r.status, method).toBe(404);
    }
    expect(await prisma.sale.count()).toBe(1);
  });
});
