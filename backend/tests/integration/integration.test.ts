/**
 * INTEGRATION TESTS - bottom-up order:
 *   Layer 1  database constraints (PostgreSQL <-> schema)                          IT-015
 *   Layer 2  stock primitives inside real transactions (service <-> database)       IT-016
 *   Layer 3  authentication middleware <-> user table                               IT-017
 *   Layer 4  module-to-module flows (pumps/tanks/sales/deliveries/shifts/reports)   IT-018 .. IT-024
 * IDs continue the numbering of the pre-existing integration tests (IT-001 .. IT-014).
 * No stubs are used except the explicit fault injection in IT-022, which wraps the real transaction client.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { env } from '../../src/config/env';
import { decrementStock, incrementStock } from '../../src/modules/tanks/inventory.service';
import { activeShift, api, auth, D, makeUser, notificationsOf, prisma, resetDb, sell, station } from '../helpers';

beforeEach(resetDb);

const get = (path: string, token: string) => api().get(path).set(auth(token));
const post = (path: string, token: string, body: unknown) => api().post(path).set(auth(token)).send(body as object);
const HOUR = 3_600_000;

/** Returns the Prisma/PostgreSQL error code, or 'NO_ERROR' if the statement unexpectedly succeeded. */
async function dbError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'NO_ERROR';
  } catch (e) {
    const err = e as { code?: string; message?: string };
    if (err.code) return err.code;
    // Prisma 6 reports PostgreSQL foreign-key violations as PrismaClientUnknownRequestError (no P-code)
    return /foreign key constraint/i.test(err.message ?? '') ? 'FK_VIOLATION' : String(err.message).slice(0, 80);
  }
}

describe('Layer 1 - database constraints', () => {
  it('IT-015 PostgreSQL itself enforces uniqueness, one-active-shift, one-reconciliation, CHECK ranges and RESTRICT foreign keys', async () => {
    const s = await station();
    const shift = await activeShift(s);

    // unique pump number, unique (supplier, invoice), unique reconciliation per shift
    expect(await dbError(prisma.pump.create({ data: { pumpNumber: 1, tankId: s.tank.id, fuelTypeId: s.petrol.id } }))).toBe('P2002');
    const del = { supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: D(10), unitCost: D(1000), totalCost: D(10000), invoiceReference: 'DUP', deliveredAt: new Date(), recordedByUserId: s.manager.user.id };
    await prisma.fuelDelivery.create({ data: del });
    expect(await dbError(prisma.fuelDelivery.create({ data: del }))).toBe('P2002');

    // partial unique index: a second ACTIVE shift for the same attendant
    const second = { attendantId: s.attendant.user.id, assignedByUserId: s.manager.user.id, status: 'ACTIVE' as const, scheduledStartAt: new Date(Date.now() + 20 * HOUR), scheduledEndAt: new Date(Date.now() + 28 * HOUR) };
    expect(await dbError(prisma.shift.create({ data: second }))).toBe('P2002');
    expect(await dbError(prisma.shift.create({ data: { ...second, status: 'SCHEDULED' } }))).toBe('NO_ERROR'); // only ACTIVE is restricted

    // CHECK constraints
    expect(await dbError(prisma.fuelTank.update({ where: { id: s.tank.id }, data: { currentQuantityLitres: D(-1) } }))).not.toBe('NO_ERROR');
    expect(await dbError(prisma.fuelTank.update({ where: { id: s.tank.id }, data: { currentQuantityLitres: D('1000.001') } }))).not.toBe('NO_ERROR');
    expect(await dbError(prisma.fuelTank.update({ where: { id: s.tank.id }, data: { capacityLitres: D(0) } }))).not.toBe('NO_ERROR');
    expect(await dbError(prisma.fuelType.update({ where: { id: s.petrol.id }, data: { currentUnitPrice: D(0) } }))).not.toBe('NO_ERROR');
    expect(await dbError(prisma.shift.update({ where: { id: shift.id }, data: { closingMeterReading: D(1) } }))).not.toBe('NO_ERROR'); // opening is 1000

    // RESTRICT foreign keys: referenced rows cannot be deleted
    expect(await dbError(prisma.fuelType.delete({ where: { id: s.petrol.id } }))).toBe('FK_VIOLATION');
    expect(await dbError(prisma.user.delete({ where: { id: s.attendant.user.id } }))).toBe('FK_VIOLATION');
    expect(await dbError(prisma.fuelTank.delete({ where: { id: s.tank.id } }))).toBe('FK_VIOLATION');
  });
});

describe('Layer 2 - stock primitives inside real transactions', () => {
  it('IT-016 decrementStock/incrementStock honour exact boundaries, refuse inactive tanks and roll back with the transaction', async () => {
    const s = await station({ qty: 100, capacity: 200 });
    const run = <T>(fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) => prisma.$transaction(fn);

    expect((await run((tx) => decrementStock(tx, s.tank.id, D('100.001'))))).toBeNull(); // 1 ml too much
    expect((await run((tx) => decrementStock(tx, s.tank.id, D('100'))))?.toString()).toBe('0'); // exactly everything
    expect(await run((tx) => decrementStock(tx, s.tank.id, D('0.001')))).toBeNull(); // empty
    expect(await run((tx) => incrementStock(tx, s.tank.id, D('200.001')))).toBeNull(); // 1 ml over capacity
    expect((await run((tx) => incrementStock(tx, s.tank.id, D('200'))))?.toString()).toBe('200'); // exactly full

    await prisma.fuelTank.update({ where: { id: s.tank.id }, data: { isActive: false } });
    expect(await run((tx) => decrementStock(tx, s.tank.id, D(1)))).toBeNull();
    expect(await run((tx) => incrementStock(tx, s.tank.id, D(0)))).toBeNull();

    await prisma.fuelTank.update({ where: { id: s.tank.id }, data: { isActive: true } });
    await expect(
      run(async (tx) => {
        await decrementStock(tx, s.tank.id, D(50));
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    expect((await prisma.fuelTank.findUniqueOrThrow({ where: { id: s.tank.id } })).currentQuantityLitres.toString()).toBe('200'); // rolled back
  });
});

describe('Layer 3 - authentication middleware <-> users table', () => {
  it('IT-017 forged, expired, stale or orphaned tokens are refused; role and activation changes apply immediately without re-login', async () => {
    const s = await station();
    const u = s.attendant;
    const ok = await get('/api/auth/me', u.token);
    expect(ok.status).toBe(200);

    // tampered payload / wrong secret / expired / unknown user / stale token version
    const [h, , sig] = u.token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: s.owner.user.id, tv: 0, iat: 1, exp: 9999999999 })).toString('base64url');
    const forged = [
      `${h}.${forgedPayload}.${sig}`,
      jwt.sign({ tv: 0 }, 'x'.repeat(40), { subject: u.user.id }),
      jwt.sign({ tv: 0 }, env.JWT_SECRET, { subject: u.user.id, expiresIn: -10 }),
      jwt.sign({ tv: 0 }, env.JWT_SECRET, { subject: '3b241101-e2bb-4255-8caf-4136c566a962', expiresIn: '1h' }),
      jwt.sign({ tv: 99 }, env.JWT_SECRET, { subject: u.user.id, expiresIn: '1h' }),
    ];
    for (const t of forged) expect((await get('/api/auth/me', t)).status).toBe(401);
    expect((await api().get('/api/auth/me').set('Authorization', `Token ${u.token}`)).status).toBe(401); // wrong scheme

    // privileges are read from the database on every request
    expect((await get('/api/tanks', u.token)).status).toBe(403);
    await prisma.user.update({ where: { id: u.user.id }, data: { role: 'MANAGER' } });
    expect((await get('/api/tanks', u.token)).status).toBe(200); // promoted: effective with the same token
    await prisma.user.update({ where: { id: u.user.id }, data: { role: 'ATTENDANT' } });
    expect((await get('/api/tanks', u.token)).status).toBe(403); // demoted again
    await prisma.user.update({ where: { id: u.user.id }, data: { isActive: false } });
    expect((await get('/api/auth/me', u.token)).status).toBe(401); // deactivated: cut off at once
  });
});

describe('Layer 4 - module-to-module flows', () => {
  it('IT-018 moving a pump to another tank redirects later sales to the new tank and fuel type', async () => {
    const s = await station();
    const dieselTank = await prisma.fuelTank.create({
      data: { name: 'Tank D', fuelTypeId: s.diesel.id, capacityLitres: D(1000), currentQuantityLitres: D(400), lowStockThresholdLitres: D(50) },
    });
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });
    expect((await api().patch(`/api/pumps/${s.pump.id}`).set(auth(s.manager.token)).send({ tankId: dieselTank.id })).status).toBe(200);
    const sale = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 20 });
    expect(sale.body.data).toMatchObject({ unitPriceAtSale: '1830', totalAmount: '36600', fuelType: { code: 'DSL' } });
    const q = async (id: string) => (await prisma.fuelTank.findUniqueOrThrow({ where: { id } })).currentQuantityLitres.toString();
    expect([await q(s.tank.id), await q(dieselTank.id)]).toEqual(['490', '380']);
    // a "petrol" fuel type id is now refused for this (diesel) pump
    expect((await sell(s.attendant.token, { pumpId: s.pump.id, fuelTypeId: s.petrol.id, quantityLitres: 1 })).body.error.code).toBe('FUEL_TYPE_MISMATCH');
  });

  it('IT-019 a delivery lifts a low tank above its threshold, clears the low-stock flag, and a later sale alerts again', async () => {
    const s = await station({ qty: 120, threshold: 100 });
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 30 }); // 90 <= 100 -> alert #1
    expect(await notificationsOf(s.manager.user.id, 'LOW_STOCK')).toHaveLength(1);
    expect((await prisma.fuelTank.findUniqueOrThrow({ where: { id: s.tank.id } })).lowStockAlerted).toBe(true);

    const d = await post('/api/deliveries', s.manager.token, {
      supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: 400, unitCost: 1500, invoiceReference: 'IT-19', deliveredAt: new Date(Date.now() - 1000).toISOString(),
    });
    expect(d.status).toBe(201);
    expect((await prisma.fuelTank.findUniqueOrThrow({ where: { id: s.tank.id } })).lowStockAlerted).toBe(false); // recovered
    expect(await notificationsOf(s.manager.user.id, 'LOW_STOCK')).toHaveLength(1); // no new alert for the recovery

    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 420 }); // 490 -> 70 <= 100
    expect(await notificationsOf(s.manager.user.id, 'LOW_STOCK')).toHaveLength(2); // alert #2
    expect(await notificationsOf(s.attendant.user.id, 'LOW_STOCK')).toHaveLength(0); // attendants never get stock alerts
  });

  it('IT-020 the same sales give identical totals in the shift summary, sales report, dashboard, and payment breakdown', async () => {
    const s = await station();
    const shift = await activeShift(s);
    const plan: [number | string, 'CASH' | 'MOBILE_MONEY' | 'CARD'][] = [[10, 'CASH'], ['7.5', 'MOBILE_MONEY'], [3, 'CARD'], ['12.345', 'CASH'], [1, 'MOBILE_MONEY']];
    for (const [q, m] of plan) expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: q, paymentMethod: m })).status).toBe(201);
    const litres = plan.reduce((a, [q]) => a.add(D(q)), D(0));
    const revenue = plan.reduce((a, [q]) => a.add(D(q).mul(1850).toDecimalPlaces(0, 4)), D(0));

    const shiftView = (await get(`/api/shifts/${shift.id}`, s.manager.token)).body.data;
    const report = (await get('/api/reports/sales', s.manager.token)).body.totals;
    const summary = (await get('/api/reports/sales/summary', s.manager.token)).body.data;
    const dash = (await get('/api/dashboard/summary', s.manager.token)).body.data.today;
    const attendantDash = (await get('/api/dashboard/summary', s.attendant.token)).body.data.today;

    for (const view of [
      [shiftView.totalSalesAmount, shiftView.totalLitresSold], [report.revenue, report.litres], [dash.revenue, dash.litres], [attendantDash.revenue, attendantDash.litres],
    ]) expect([view[0], view[1]]).toEqual([revenue.toString(), litres.toString()]);
    expect(shiftView.salesCount).toBe(5);
    expect(shiftView.breakdown.byPaymentMethod.reduce((a: ReturnType<typeof D>, p: { amount: string }) => a.add(p.amount), D(0)).toString()).toBe(revenue.toString());
    expect(summary.byPaymentMethod.reduce((a: ReturnType<typeof D>, p: { revenue: string }) => a.add(p.revenue), D(0)).toString()).toBe(revenue.toString());
    expect(summary.byFuelType).toHaveLength(1);
  });

  it('IT-021 stock conservation: opening + deliveries - sales = tank quantity, and rejected requests change nothing', async () => {
    const s = await station({ qty: 300, capacity: 1000 });
    await activeShift(s);
    let expected = D(300);
    const deliver = async (q: number, inv: string) => {
      const r = await post('/api/deliveries', s.manager.token, { supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: q, unitCost: 1400, invoiceReference: inv, deliveredAt: new Date(Date.now() - 1000).toISOString() });
      if (r.status === 201) expected = expected.add(q);
      return r.status;
    };
    const sellQ = async (q: number) => {
      const r = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: q });
      if (r.status === 201) expected = expected.sub(q);
      return r.status;
    };
    expect([await sellQ(120), await sellQ(500), await deliver(400, 'C-1'), await deliver(900, 'C-2'), await sellQ(75.25), await deliver(0.5, 'C-3'), await sellQ(10000)]).toEqual([201, 422, 201, 422, 201, 201, 422]);
    const tank = (await prisma.fuelTank.findUniqueOrThrow({ where: { id: s.tank.id } })).currentQuantityLitres;
    expect(tank.toString()).toBe(expected.toString());
    const sold = (await prisma.sale.aggregate({ _sum: { quantityLitres: true } }))._sum.quantityLitres!;
    const delivered = (await prisma.fuelDelivery.aggregate({ _sum: { quantityLitres: true } }))._sum.quantityLitres!;
    expect(D(300).add(delivered).sub(sold).toString()).toBe(tank.toString());
  });

  it('IT-022 FAULT INJECTION: if the sale insert fails after stock was deducted, the whole transaction rolls back (FF-FR-044)', async () => {
    const s = await station({ qty: 500 });
    await activeShift(s);
    const original = prisma.$transaction.bind(prisma);
    const spy = vi.spyOn(prisma, '$transaction').mockImplementation(((fn: (tx: never) => Promise<unknown>, opts?: never) =>
      original(async (tx) => {
        const proxy = new Proxy(tx as object, {
          get(target, prop) {
            if (prop === 'sale') {
              return new Proxy((target as Record<string, object>).sale, {
                get(t, m) {
                  if (m === 'create') return () => Promise.reject(new Error('injected failure after stock deduction'));
                  return (t as Record<string | symbol, unknown>)[m];
                },
              });
            }
            return Reflect.get(target, prop);
          },
        });
        return fn(proxy as never);
      }, opts)) as never);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const res = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 40 });
    spy.mockRestore();
    quiet.mockRestore();

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('injected'); // internal message is not leaked
    expect((await prisma.fuelTank.findUniqueOrThrow({ where: { id: s.tank.id } })).currentQuantityLitres.toString()).toBe('500'); // deduction rolled back
    expect(await prisma.sale.count()).toBe(0);
    expect(await notificationsOf(s.attendant.user.id, 'SALE_RECORDED')).toHaveLength(0);
    expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 40 })).status).toBe(201); // the system still works afterwards
  });

  it('IT-023 RACE: sales fired while the shift is being closed either commit before the freeze or are refused - totals always match', async () => {
    const s = await station({ qty: 900, capacity: 1000 });
    const shift = await activeShift(s, s.attendant, 0);
    const sales = Array.from({ length: 12 }, () => sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 5 }));
    const end = post(`/api/shifts/${shift.id}/end`, s.attendant.token, { closingMeterReading: 60 });
    const results = await Promise.all([...sales, end]);
    const accepted = results.slice(0, 12).filter((r) => r.status === 201).length;
    const rejected = results.slice(0, 12).filter((r) => r.status === 422);
    const busy = results.slice(0, 12).filter((r) => r.status === 503); // documented retry-able contention response
    expect(accepted + rejected.length + busy.length).toBe(12); // nothing else (in particular no 500s)
    expect(results[12].status).toBe(200);
    rejected.forEach((r) => expect(['NO_ACTIVE_SHIFT', 'SHIFT_NOT_ACTIVE']).toContain(r.body.error.code));

    const frozen = await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } });
    const committed = await prisma.sale.aggregate({ where: { shiftId: shift.id }, _sum: { quantityLitres: true, totalAmount: true }, _count: true });
    expect(committed._count).toBe(accepted);
    expect(frozen.totalLitresSold.toString()).toBe((committed._sum.quantityLitres ?? D(0)).toString());
    expect(frozen.totalSalesAmount.toString()).toBe((committed._sum.totalAmount ?? D(0)).toString());
    expect(frozen.status).toBe('CLOSED');
  });

  it('IT-024 notification fan-out reaches only ACTIVE owners/managers: a deactivated manager receives nothing', async () => {
    const s = await station();
    const extraManager = await makeUser('MANAGER');
    await prisma.user.update({ where: { id: extraManager.user.id }, data: { isActive: false } });
    const r = await post('/api/deliveries', s.manager.token, {
      supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: 50, unitCost: 1400, invoiceReference: 'FAN-1', deliveredAt: new Date(Date.now() - 1000).toISOString(),
    });
    expect(r.status).toBe(201);
    for (const u of [s.owner, s.manager]) expect(await notificationsOf(u.user.id, 'FUEL_DELIVERY')).toHaveLength(1);
    for (const u of [extraManager, s.attendant, s.attendant2]) expect(await notificationsOf(u.user.id, 'FUEL_DELIVERY')).toHaveLength(0);
  });
});
