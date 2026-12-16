import { beforeEach, describe, expect, it } from 'vitest';
import { activeShift, api, auth, D, prisma, resetDb, sell, station, tankQty } from './helpers';

beforeEach(resetDb);

describe('fuel sales', () => {
  it('records a sale, deducts stock, and returns a receipt', async () => {
    const s = await station();
    await activeShift(s);
    const res = await sell(s.attendant.token, { pumpId: s.pump.id, fuelTypeId: s.petrol.id, quantityLitres: 40, paymentMethod: 'MOBILE_MONEY' });
    expect(res.status).toBe(201);
    const sale = res.body.data;
    expect(sale.saleReference).toMatch(/^FF-\d{8}-[0-9A-F]{6}$/);
    expect(sale).toMatchObject({ paymentMethod: 'MOBILE_MONEY', unitPriceAtSale: '1850', totalAmount: '74000' });
    expect(sale.attendant.id).toBe(s.attendant.user.id);
    expect(sale.pump.pumpNumber).toBe(1);
    expect((await tankQty(s.tank.id)).toString()).toBe('460');
  });

  it('calculates totals with exact decimal arithmetic, rounded half-up to whole RWF', async () => {
    const s = await station();
    await activeShift(s);
    await prisma.fuelType.update({ where: { id: s.petrol.id }, data: { currentUnitPrice: D('1849.99') } });
    // 12.345 x 1849.99 = 22837.77... ; 0.1 L x 1849.99... never touches float
    const res = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: '12.345' });
    expect(res.status).toBe(201);
    expect(res.body.data.totalAmount).toBe('22838');
    const half = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: '0.5' }); // 924.995 -> 925
    expect(half.body.data.totalAmount).toBe('925');
    expect((await tankQty(s.tank.id)).toString()).toBe('487.155');
  });

  it('ignores/rejects client-supplied price, total, shift and attendant fields', async () => {
    const s = await station();
    await activeShift(s);
    for (const extra of [{ totalAmount: 1 }, { unitPriceAtSale: 1 }, { unitPrice: 1 }, { attendantId: s.attendant2.user.id }, { shiftId: s.pump.id }]) {
      const res = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 5, ...extra });
      expect(res.status).toBe(400);
    }
    expect((await tankQty(s.tank.id)).toString()).toBe('500');
  });

  it('keeps historical sale prices after the fuel price changes', async () => {
    const s = await station();
    await activeShift(s);
    const before = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });
    const patch = await api().patch(`/api/fuel-types/${s.petrol.id}`).set(auth(s.manager.token)).send({ currentUnitPrice: 2000 });
    expect(patch.status).toBe(200);
    const after = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });

    const old = await api().get(`/api/sales/${before.body.data.id}`).set(auth(s.owner.token));
    expect(old.body.data).toMatchObject({ unitPriceAtSale: '1850', totalAmount: '18500' });
    expect(after.body.data).toMatchObject({ unitPriceAtSale: '2000', totalAmount: '20000' });
  });

  it('rejects a sale without an active shift and changes no stock', async () => {
    const s = await station();
    const res = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('NO_ACTIVE_SHIFT');
    // a merely SCHEDULED shift does not count either
    await prisma.shift.create({
      data: { attendantId: s.attendant.user.id, assignedByUserId: s.manager.user.id, scheduledStartAt: new Date(), scheduledEndAt: new Date(Date.now() + 3_600_000) },
    });
    expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 })).status).toBe(422);
    expect((await tankQty(s.tank.id)).toString()).toBe('500');
    expect(await prisma.sale.count()).toBe(0);
  });

  it("does not let an attendant sell on someone else's shift; managers cannot sell at all", async () => {
    const s = await station();
    await activeShift(s, s.attendant);
    expect((await sell(s.attendant2.token, { pumpId: s.pump.id, quantityLitres: 5 })).body.error.code).toBe('NO_ACTIVE_SHIFT');
    expect((await sell(s.manager.token, { pumpId: s.pump.id, quantityLitres: 5 })).status).toBe(403);
  });

  it('rejects a sale through an out-of-service pump', async () => {
    const s = await station();
    await activeShift(s);
    await prisma.pump.update({ where: { id: s.pump.id }, data: { status: 'OUT_OF_SERVICE' } });
    const res = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PUMP_OUT_OF_SERVICE');
    expect((await tankQty(s.tank.id)).toString()).toBe('500');
  });

  it('rejects a sale for a deactivated fuel type or a mismatching fuel type', async () => {
    const s = await station();
    await activeShift(s);
    const mismatch = await sell(s.attendant.token, { pumpId: s.pump.id, fuelTypeId: s.diesel.id, quantityLitres: 5 });
    expect(mismatch.body.error.code).toBe('FUEL_TYPE_MISMATCH');
    await prisma.fuelType.update({ where: { id: s.petrol.id }, data: { isActive: false } });
    expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 5 })).body.error.code).toBe('FUEL_TYPE_INACTIVE');
  });

  it('rejects insufficient fuel and leaves stock and sales untouched', async () => {
    const s = await station({ qty: 50, threshold: 10 });
    await activeShift(s);
    const res = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 50.001 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await tankQty(s.tank.id)).toString()).toBe('50');
    expect(await prisma.sale.count()).toBe(0);
    expect(await prisma.notification.count({ where: { type: 'SALE_RECORDED' } })).toBe(0);
    // selling exactly what is left is fine and empties the tank
    expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 50 })).status).toBe(201);
    expect((await tankQty(s.tank.id)).toString()).toBe('0');
  });

  it.each([0, -5, 'abc', '', null])('rejects invalid quantity %j', async (q) => {
    const s = await station();
    await activeShift(s);
    const res = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: q });
    expect(res.status).toBe(400);
    expect((await tankQty(s.tank.id)).toString()).toBe('500');
  });

  it('never oversells under concurrent requests', async () => {
    const s = await station({ qty: 100, threshold: 10 });
    await activeShift(s);
    const results = await Promise.all(Array.from({ length: 8 }, () => sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 30 })));
    const ok = results.filter((r) => r.status === 201).length;
    expect(ok).toBe(3); // 3 x 30 = 90 <= 100 < 120
    expect(results.filter((r) => r.status === 422)).toHaveLength(5);
    expect((await tankQty(s.tank.id)).toString()).toBe('10');
    expect(await prisma.sale.count()).toBe(3);
  });

  it('is idempotent for a retried request with the same key', async () => {
    const s = await station();
    await activeShift(s);
    const key = 'retry-key-12345';
    const first = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 20, idempotencyKey: key });
    const second = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 20, idempotencyKey: key });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.replayed).toBe(true);
    expect(second.body.data.id).toBe(first.body.data.id);
    expect((await tankQty(s.tank.id)).toString()).toBe('480');
    expect(await prisma.sale.count()).toBe(1);
  });

  it('blocks sales after the shift is closed', async () => {
    const s = await station();
    const shift = await activeShift(s, s.attendant, 1000);
    expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 })).status).toBe(201);
    const end = await api().post(`/api/shifts/${shift.id}/end`).set(auth(s.attendant.token)).send({ closingMeterReading: 1010 });
    expect(end.status).toBe(200);
    const late = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });
    expect(late.status).toBe(422);
    expect(late.body.error.code).toBe('NO_ACTIVE_SHIFT');
    expect((await tankQty(s.tank.id)).toString()).toBe('490');
    expect(await prisma.sale.count()).toBe(1);
  });

  it('lists sales with search, filters, pagination and totals; attendants see only their own', async () => {
    const s = await station();
    await activeShift(s, s.attendant);
    await activeShift(s, s.attendant2);
    for (let i = 0; i < 3; i++) await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });
    const mine2 = await sell(s.attendant2.token, { pumpId: s.pump.id, quantityLitres: 20, paymentMethod: 'CARD' });

    const all = await api().get('/api/sales?pageSize=2').set(auth(s.manager.token));
    expect(all.body.meta).toMatchObject({ total: 4, totalPages: 2, pageSize: 2, totalAmount: '92500', totalLitres: '50' });
    expect(all.body.data).toHaveLength(2);

    const ref = mine2.body.data.saleReference.slice(-6);
    expect((await api().get(`/api/sales?search=${ref}`).set(auth(s.manager.token))).body.data).toHaveLength(1);
    expect((await api().get('/api/sales?paymentMethod=CARD').set(auth(s.manager.token))).body.data).toHaveLength(1);
    expect((await api().get('/api/sales').set(auth(s.attendant.token))).body.data).toHaveLength(3);
    expect((await api().get('/api/sales').set(auth(s.attendant2.token))).body.data).toHaveLength(1);
  });
});
