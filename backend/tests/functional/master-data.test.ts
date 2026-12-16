/**
 * FUNCTIONAL TESTS (black-box) - fuel types, tanks, pumps and suppliers.
 * Techniques: equivalence partitioning (EP), boundary value analysis (BVA), role-based decision tables, error guessing.
 * Test IDs continue the numbering of the pre-existing functional tests (FT-001 .. FT-052).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { activeShift, api, auth, D, prisma, resetDb, sell, station } from '../helpers';

beforeEach(resetDb);

const post = (path: string, token: string, body: unknown) => api().post(path).set(auth(token)).send(body as object);
const patch = (path: string, token: string, body: unknown) => api().patch(path).set(auth(token)).send(body as object);
const get = (path: string, token: string) => api().get(path).set(auth(token));
const code = (r: { body: { error?: { code: string } } }) => r.body.error?.code;

describe('fuel types (FF-FR-020)', () => {
  it('FT-053 a manager creates a fuel type; the code is upper-cased and the price kept exactly', async () => {
    const s = await station();
    const res = await post('/api/fuel-types', s.manager.token, { name: 'Kerosene', code: 'ker', currentUnitPrice: 1500 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Kerosene', code: 'KER', currentUnitPrice: '1500', isActive: true });
  });

  it('FT-054 duplicate name or duplicate code is rejected with 409 DUPLICATE', async () => {
    const s = await station();
    expect(code(await post('/api/fuel-types', s.owner.token, { name: 'Petrol', code: 'XXX', currentUnitPrice: 1 }))).toBe('DUPLICATE');
    expect(code(await post('/api/fuel-types', s.owner.token, { name: 'Other', code: 'pet', currentUnitPrice: 1 }))).toBe('DUPLICATE');
  });

  it('FT-055 invalid partitions are rejected with 400 (bad code characters, short name, zero/negative/text price, missing fields)', async () => {
    const s = await station();
    const bad: object[] = [
      { name: 'Ok name', code: 'K E', currentUnitPrice: 1000 },
      { name: 'K', code: 'KER', currentUnitPrice: 1000 },
      { name: 'Ok name', code: 'K', currentUnitPrice: 1000 },
      { name: 'Ok name', code: 'KER', currentUnitPrice: 0 },
      { name: 'Ok name', code: 'KER', currentUnitPrice: -5 },
      { name: 'Ok name', code: 'KER', currentUnitPrice: 'abc' },
      { name: 'Ok name', code: 'KER' },
      {},
    ];
    for (const b of bad) {
      const r = await post('/api/fuel-types', s.owner.token, b);
      expect([r.status, code(r)], JSON.stringify(b)).toEqual([400, 'VALIDATION_ERROR']);
    }
  });

  it('FT-056 price upper boundary: 10,000,000 accepted, 10,000,001 rejected', async () => {
    const s = await station();
    expect((await post('/api/fuel-types', s.owner.token, { name: 'Max fuel', code: 'MAX', currentUnitPrice: 10_000_000 })).status).toBe(201);
    expect((await post('/api/fuel-types', s.owner.token, { name: 'Over fuel', code: 'OVR', currentUnitPrice: 10_000_001 })).status).toBe(400);
  });

  it('FT-057 a price with more than 2 decimal places is rejected instead of being silently rounded', async () => {
    const s = await station();
    const r = await post('/api/fuel-types', s.owner.token, { name: 'Precise', code: 'PRC', currentUnitPrice: '1850.555' });
    // Expected: validation error. A silent change of the entered value to 1850.56 would alter a financial figure.
    expect(r.status, `stored price: ${r.body.data?.currentUnitPrice}`).toBe(400);
  });

  it('FT-058 update: change price, deactivate; empty body, unknown id and duplicate name are rejected', async () => {
    const s = await station();
    const p = await patch(`/api/fuel-types/${s.petrol.id}`, s.manager.token, { currentUnitPrice: 1900 });
    expect([p.status, p.body.data.currentUnitPrice]).toEqual([200, '1900']);
    expect((await patch(`/api/fuel-types/${s.diesel.id}`, s.manager.token, { isActive: false })).body.data.isActive).toBe(false);
    expect((await patch(`/api/fuel-types/${s.petrol.id}`, s.manager.token, {})).status).toBe(400);
    expect((await patch('/api/fuel-types/3b241101-e2bb-4255-8caf-4136c566a962', s.manager.token, { name: 'Whatever' })).status).toBe(404);
    expect(code(await patch(`/api/fuel-types/${s.petrol.id}`, s.manager.token, { name: 'Diesel' }))).toBe('DUPLICATE');
  });

  it('FT-059 list: all authenticated roles can read; ?active=true hides deactivated types; ordered by name', async () => {
    const s = await station();
    await prisma.fuelType.update({ where: { id: s.diesel.id }, data: { isActive: false } });
    const all = await get('/api/fuel-types', s.attendant.token);
    expect(all.body.data.map((f: { name: string }) => f.name)).toEqual(['Diesel', 'Petrol']);
    const active = await get('/api/fuel-types?active=true', s.attendant.token);
    expect(active.body.data.map((f: { name: string }) => f.name)).toEqual(['Petrol']);
    expect((await get('/api/fuel-types?active=maybe', s.attendant.token)).status).toBe(400);
  });

  it('FT-060 attendants cannot create or change fuel types (403); anonymous callers get 401', async () => {
    const s = await station();
    expect((await post('/api/fuel-types', s.attendant.token, { name: 'Nope', code: 'NOP', currentUnitPrice: 1 })).status).toBe(403);
    expect((await patch(`/api/fuel-types/${s.petrol.id}`, s.attendant.token, { currentUnitPrice: 1 })).status).toBe(403);
    expect((await api().get('/api/fuel-types')).status).toBe(401);
  });
});

describe('tanks (FF-FR-021, FF-FR-028)', () => {
  const tankBody = (s: Awaited<ReturnType<typeof station>>, over: Record<string, unknown> = {}) => ({
    name: 'Tank B',
    fuelTypeId: s.diesel.id,
    capacityLitres: 2000,
    currentQuantityLitres: 800,
    lowStockThresholdLitres: 200,
    ...over,
  });

  it('FT-061 creates a tank and reports stockStatus and fillPercent', async () => {
    const s = await station();
    const res = await post('/api/tanks', s.manager.token, tankBody(s));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Tank B', stockStatus: 'NORMAL', fillPercent: 40, isActive: true });
    expect(res.body.data.fuelType.name).toBe('Diesel');
  });

  it('FT-062 boundaries: quantity = capacity accepted; capacity + 0.001 rejected; threshold = capacity accepted, above rejected; quantity 0 is EMPTY', async () => {
    const s = await station();
    const full = await post('/api/tanks', s.owner.token, tankBody(s, { name: 'Full', capacityLitres: 1000, currentQuantityLitres: 1000, lowStockThresholdLitres: 1000 }));
    expect([full.status, full.body.data.fillPercent]).toEqual([201, 100]);
    const over = await post('/api/tanks', s.owner.token, tankBody(s, { name: 'Over', capacityLitres: 1000, currentQuantityLitres: '1000.001' }));
    expect([over.status, code(over)]).toEqual([422, 'EXCEEDS_CAPACITY']);
    const thr = await post('/api/tanks', s.owner.token, tankBody(s, { name: 'Thr', capacityLitres: 1000, lowStockThresholdLitres: '1000.001' }));
    expect([thr.status, code(thr)]).toEqual([422, 'INVALID_THRESHOLD']);
    const empty = await post('/api/tanks', s.owner.token, tankBody(s, { name: 'Empty', currentQuantityLitres: 0 }));
    expect([empty.status, empty.body.data.stockStatus]).toEqual([201, 'EMPTY']);
    expect((await post('/api/tanks', s.owner.token, tankBody(s, { name: 'ZeroCap', capacityLitres: 0 }))).status).toBe(400);
  });

  it('FT-063 rejects an unknown/inactive fuel type (422), malformed ids (400) and duplicate names (409)', async () => {
    const s = await station();
    await prisma.fuelType.update({ where: { id: s.diesel.id }, data: { isActive: false } });
    expect(code(await post('/api/tanks', s.owner.token, tankBody(s)))).toBe('INVALID_FUEL_TYPE');
    expect(code(await post('/api/tanks', s.owner.token, tankBody(s, { fuelTypeId: '3b241101-e2bb-4255-8caf-4136c566a962' })))).toBe('INVALID_FUEL_TYPE');
    expect((await post('/api/tanks', s.owner.token, tankBody(s, { fuelTypeId: 'x' }))).status).toBe(400);
    expect(code(await post('/api/tanks', s.owner.token, tankBody(s, { name: 'Tank A', fuelTypeId: s.petrol.id })))).toBe('DUPLICATE');
  });

  it('FT-064 update: threshold change works; capacity below current stock is rejected; stock cannot be edited directly', async () => {
    const s = await station();
    const t = await patch(`/api/tanks/${s.tank.id}`, s.manager.token, { lowStockThresholdLitres: 250 });
    expect([t.status, t.body.data.lowStockThresholdLitres]).toEqual([200, '250']);
    const small = await patch(`/api/tanks/${s.tank.id}`, s.manager.token, { capacityLitres: 400 }); // current stock is 500
    expect([small.status, code(small)]).toEqual([422, 'EXCEEDS_CAPACITY']);
    const sneaky = await patch(`/api/tanks/${s.tank.id}`, s.manager.token, { name: 'Tank A2', currentQuantityLitres: 999 });
    expect(sneaky.status).toBe(200);
    expect(sneaky.body.data.currentQuantityLitres).toBe('500'); // the quantity field was ignored
    expect((await patch(`/api/tanks/${s.tank.id}`, s.manager.token, {})).status).toBe(400);
    expect((await patch('/api/tanks/3b241101-e2bb-4255-8caf-4136c566a962', s.manager.token, { name: 'Zzz' })).status).toBe(404);
  });

  it('FT-065 a tank with an ACTIVE pump cannot be deactivated (409); it can once the pump is out of service', async () => {
    const s = await station();
    expect((await patch(`/api/tanks/${s.tank.id}`, s.manager.token, { isActive: false })).status).toBe(409);
    await patch(`/api/pumps/${s.pump.id}`, s.manager.token, { status: 'OUT_OF_SERVICE' });
    const ok = await patch(`/api/tanks/${s.tank.id}`, s.manager.token, { isActive: false });
    expect([ok.status, ok.body.data.isActive]).toEqual([200, false]);
  });

  it('FT-066 read one tank / list tanks; unknown id -> 404, malformed id -> 400', async () => {
    const s = await station();
    expect((await get(`/api/tanks/${s.tank.id}`, s.owner.token)).body.data.name).toBe('Tank A');
    expect((await get('/api/tanks', s.owner.token)).body.data).toHaveLength(1);
    expect((await get('/api/tanks/3b241101-e2bb-4255-8caf-4136c566a962', s.owner.token)).status).toBe(404);
    expect((await get('/api/tanks/abc', s.owner.token)).status).toBe(400);
  });

  it('FT-067 inventory totals stock per fuel type and leaves inactive tanks out of the totals', async () => {
    const s = await station();
    await post('/api/tanks', s.owner.token, tankBody(s, { name: 'Tank P2', fuelTypeId: s.petrol.id, capacityLitres: 500, currentQuantityLitres: 300 }));
    await prisma.fuelTank.create({
      data: { name: 'Old tank', fuelTypeId: s.petrol.id, capacityLitres: D(100), currentQuantityLitres: D(90), lowStockThresholdLitres: D(10), isActive: false },
    });
    const inv = (await get('/api/inventory', s.manager.token)).body.data;
    expect(inv.tanks).toHaveLength(3);
    const petrol = inv.byFuelType.find((f: { code: string }) => f.code === 'PET');
    expect(petrol).toMatchObject({ quantityLitres: '800', capacityLitres: '1500', tanks: 2 });
  });

  it('FT-068 tank history lists sales (negative) and deliveries (positive), newest first', async () => {
    const s = await station();
    await activeShift(s);
    await post('/api/deliveries', s.manager.token, {
      supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: 100, unitCost: 1500,
      invoiceReference: 'H-1', deliveredAt: new Date(Date.now() - 60_000).toISOString(),
    });
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 25 });
    const h = (await get(`/api/tanks/${s.tank.id}/history`, s.manager.token)).body.data;
    expect(h.map((e: { kind: string }) => e.kind)).toEqual(['SALE', 'DELIVERY']);
    expect([h[0].litresChange, h[1].litresChange]).toEqual(['-25', '100']);
  });

  it('FT-069 attendants cannot read or change tanks or inventory (403)', async () => {
    const s = await station();
    for (const r of [await get('/api/tanks', s.attendant.token), await get('/api/inventory', s.attendant.token), await post('/api/tanks', s.attendant.token, tankBody(s))]) {
      expect(r.status).toBe(403);
    }
  });

  it('FT-070 numeric inputs with more precision than the 3-decimal litre storage are rejected rather than silently rounded', async () => {
    const s = await station();
    const r = await post('/api/tanks', s.owner.token, tankBody(s, { name: 'Precise', capacityLitres: '1000.12345' }));
    expect(r.status, `stored capacity: ${r.body.data?.capacityLitres}`).toBe(400);
  });
});

describe('pumps (FF-FR-023, FF-FR-024)', () => {
  it('FT-071 creates a pump whose fuel type is derived from its tank; default status ACTIVE', async () => {
    const s = await station();
    const res = await post('/api/pumps', s.manager.token, { pumpNumber: 2, tankId: s.tank.id });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ pumpNumber: 2, status: 'ACTIVE', fuelTypeId: s.petrol.id });
    // a client-supplied fuel type is ignored: the pump always mirrors its tank
    const r2 = await post('/api/pumps', s.manager.token, { pumpNumber: 3, tankId: s.tank.id, fuelTypeId: s.diesel.id });
    expect(r2.body.data.fuelTypeId).toBe(s.petrol.id);
  });

  it('FT-072 pump number boundaries: 0 and 1000 rejected, 2 and 999 accepted, text rejected', async () => {
    const s = await station();
    for (const [n, expected] of [[0, 400], [1000, 400], ['abc', 400], [-1, 400], [1.5, 400], [2, 201], [999, 201]] as const) {
      expect((await post('/api/pumps', s.owner.token, { pumpNumber: n, tankId: s.tank.id })).status, `pumpNumber=${n}`).toBe(expected);
    }
  });

  it('FT-073 duplicate pump number -> 409; unknown/inactive tank -> 422 INVALID_TANK', async () => {
    const s = await station();
    expect(code(await post('/api/pumps', s.owner.token, { pumpNumber: 1, tankId: s.tank.id }))).toBe('DUPLICATE');
    expect(code(await post('/api/pumps', s.owner.token, { pumpNumber: 5, tankId: '3b241101-e2bb-4255-8caf-4136c566a962' }))).toBe('INVALID_TANK');
    await prisma.fuelTank.update({ where: { id: s.tank.id }, data: { isActive: false } });
    expect(code(await post('/api/pumps', s.owner.token, { pumpNumber: 5, tankId: s.tank.id }))).toBe('INVALID_TANK');
  });

  it('FT-074 update: set out of service, move to a tank with another fuel type (pump fuel follows), reject invalid moves', async () => {
    const s = await station();
    const diesel = await prisma.fuelTank.create({
      data: { name: 'Tank D', fuelTypeId: s.diesel.id, capacityLitres: D(1000), currentQuantityLitres: D(400), lowStockThresholdLitres: D(50) },
    });
    const oos = await patch(`/api/pumps/${s.pump.id}`, s.manager.token, { status: 'OUT_OF_SERVICE' });
    expect([oos.status, oos.body.data.status]).toEqual([200, 'OUT_OF_SERVICE']);
    const moved = await patch(`/api/pumps/${s.pump.id}`, s.manager.token, { tankId: diesel.id });
    expect([moved.status, moved.body.data.fuelTypeId]).toEqual([200, s.diesel.id]);
    await prisma.fuelTank.update({ where: { id: diesel.id }, data: { isActive: false } });
    expect(code(await patch(`/api/pumps/${s.pump.id}`, s.manager.token, { tankId: diesel.id }))).toBe('INVALID_TANK');
    expect((await patch(`/api/pumps/${s.pump.id}`, s.manager.token, {})).status).toBe(400);
    expect((await patch('/api/pumps/3b241101-e2bb-4255-8caf-4136c566a962', s.manager.token, { status: 'ACTIVE' })).status).toBe(404);
    expect((await patch(`/api/pumps/${s.pump.id}`, s.manager.token, { status: 'BROKEN' })).status).toBe(400);
  });

  it('FT-075 attendants see a reduced pump view (availability only); managers see the full tank object', async () => {
    const s = await station();
    const att = (await get('/api/pumps', s.attendant.token)).body.data[0];
    expect(att).toMatchObject({ pumpNumber: 1, availableLitres: '500', tankName: 'Tank A' });
    expect(att.tank).toBeUndefined();
    const mgr = (await get('/api/pumps', s.manager.token)).body.data[0];
    expect(mgr.tank).toMatchObject({ id: s.tank.id });
  });

  it('FT-076 attendants cannot create or change pumps (403)', async () => {
    const s = await station();
    expect((await post('/api/pumps', s.attendant.token, { pumpNumber: 9, tankId: s.tank.id })).status).toBe(403);
    expect((await patch(`/api/pumps/${s.pump.id}`, s.attendant.token, { status: 'OUT_OF_SERVICE' })).status).toBe(403);
  });

  it('FT-077 an inactive tank shows zero availability to attendants', async () => {
    const s = await station();
    await prisma.fuelTank.update({ where: { id: s.tank.id }, data: { isActive: false } });
    expect((await get('/api/pumps', s.attendant.token)).body.data[0].availableLitres).toBe(0);
  });
});

describe('suppliers (FF-FR-029)', () => {
  const body = (over: Record<string, unknown> = {}) => ({ name: 'Acme Fuels', phone: '0788123456', ...over });

  it('FT-078 creates a supplier; optional fields default to null; an empty e-mail becomes null', async () => {
    const s = await station();
    const res = await post('/api/suppliers', s.manager.token, body({ email: '', contactPerson: '', address: '   ' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Acme Fuels', email: null, contactPerson: null, address: null, isActive: true });
  });

  it('FT-079 boundaries: phone 4 chars rejected / 5 accepted; name 1 char rejected, 120 accepted, 121 rejected', async () => {
    const s = await station();
    expect((await post('/api/suppliers', s.owner.token, body({ name: 'P4', phone: '1234' }))).status).toBe(400);
    expect((await post('/api/suppliers', s.owner.token, body({ name: 'P5', phone: '12345' }))).status).toBe(201);
    expect((await post('/api/suppliers', s.owner.token, body({ name: 'A' }))).status).toBe(400);
    expect((await post('/api/suppliers', s.owner.token, body({ name: 'N'.repeat(120) }))).status).toBe(201);
    expect((await post('/api/suppliers', s.owner.token, body({ name: 'M'.repeat(121) }))).status).toBe(400);
  });

  it('FT-080 invalid e-mail -> 400; duplicate name -> 409', async () => {
    const s = await station();
    expect((await post('/api/suppliers', s.owner.token, body({ email: 'not-an-email' }))).status).toBe(400);
    expect(code(await post('/api/suppliers', s.owner.token, body({ name: 'Test Supplier' })))).toBe('DUPLICATE');
  });

  it('FT-081 update details and deactivate; empty body and unknown id are rejected', async () => {
    const s = await station();
    const r = await patch(`/api/suppliers/${s.supplier.id}`, s.manager.token, { phone: '0788999999', isActive: false });
    expect(r.body.data).toMatchObject({ phone: '0788999999', isActive: false });
    expect((await patch(`/api/suppliers/${s.supplier.id}`, s.manager.token, {})).status).toBe(400);
    expect((await patch('/api/suppliers/3b241101-e2bb-4255-8caf-4136c566a962', s.manager.token, { phone: '0788999999' })).status).toBe(404);
  });

  it('FT-082 list supports case-insensitive search by name or contact person and an active filter', async () => {
    const s = await station();
    await post('/api/suppliers', s.owner.token, body({ name: 'Rubis Energy', contactPerson: 'Jean Claude' }));
    await prisma.supplier.update({ where: { id: s.supplier.id }, data: { isActive: false } });
    const byName = await get('/api/suppliers?search=RUBIS', s.owner.token);
    expect(byName.body.data.map((x: { name: string }) => x.name)).toEqual(['Rubis Energy']);
    const byContact = await get('/api/suppliers?search=claude', s.owner.token);
    expect(byContact.body.data).toHaveLength(1);
    const active = await get('/api/suppliers?active=true', s.owner.token);
    expect(active.body.data.map((x: { name: string }) => x.name)).toEqual(['Rubis Energy']);
    const inactive = await get('/api/suppliers?active=false', s.owner.token);
    expect(inactive.body.data.map((x: { name: string }) => x.name)).toEqual(['Test Supplier']);
  });

  it('FT-083 attendants cannot access suppliers at all (403)', async () => {
    const s = await station();
    expect((await get('/api/suppliers', s.attendant.token)).status).toBe(403);
    expect((await post('/api/suppliers', s.attendant.token, body())).status).toBe(403);
  });
});
