import { beforeEach, describe, expect, it } from 'vitest';
import { api, auth, notificationsOf, prisma, resetDb, station, tankQty } from './helpers';

beforeEach(resetDb);

const body = (s: Awaited<ReturnType<typeof station>>, over: Record<string, unknown> = {}) => ({
  supplierId: s.supplier.id,
  tankId: s.tank.id,
  fuelTypeId: s.petrol.id,
  quantityLitres: 300,
  unitCost: 1600,
  invoiceReference: 'INV-001',
  deliveredAt: new Date().toISOString(),
  ...over,
});
const post = (token: string, b: object) => api().post('/api/deliveries').set(auth(token)).send(b);

describe('fuel deliveries', () => {
  it('records a delivery, increases stock, computes the total cost and notifies managers and owners', async () => {
    const s = await station();
    const res = await post(s.manager.token, body(s));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ quantityLitres: '300', unitCost: '1600', totalCost: '480000', invoiceReference: 'INV-001' });
    expect(res.body.data.recordedBy.id).toBe(s.manager.user.id);
    expect((await tankQty(s.tank.id)).toString()).toBe('800');

    for (const u of [s.owner, s.manager]) {
      const n = await notificationsOf(u.user.id, 'FUEL_DELIVERY');
      expect(n).toHaveLength(1);
      expect(n[0].relatedEntityId).toBe(res.body.data.id);
    }
    expect(await notificationsOf(s.attendant.user.id)).toHaveLength(0);
    expect((await api().get(`/api/deliveries/${res.body.data.id}`).set(auth(s.owner.token))).status).toBe(200);
  });

  it('rejects a delivery that would exceed tank capacity and changes nothing', async () => {
    const s = await station({ qty: 500, capacity: 1000 });
    const res = await post(s.owner.token, body(s, { quantityLitres: 500.001 }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CAPACITY_EXCEEDED');
    expect((await tankQty(s.tank.id)).toString()).toBe('500');
    expect(await prisma.fuelDelivery.count()).toBe(0);
    expect(await prisma.notification.count({ where: { type: 'FUEL_DELIVERY' } })).toBe(0);
    // filling exactly to capacity is allowed
    expect((await post(s.owner.token, body(s, { quantityLitres: 500 }))).status).toBe(201);
    expect((await tankQty(s.tank.id)).toString()).toBe('1000');
  });

  it('validates fuel type, supplier, tank and amounts', async () => {
    const s = await station();
    expect((await post(s.owner.token, body(s, { fuelTypeId: s.diesel.id }))).body.error.code).toBe('FUEL_TYPE_MISMATCH');
    await prisma.supplier.update({ where: { id: s.supplier.id }, data: { isActive: false } });
    expect((await post(s.owner.token, body(s))).body.error.code).toBe('INVALID_SUPPLIER');
    await prisma.supplier.update({ where: { id: s.supplier.id }, data: { isActive: true } });
    await prisma.fuelTank.update({ where: { id: s.tank.id }, data: { isActive: false } });
    expect((await post(s.owner.token, body(s))).body.error.code).toBe('INVALID_TANK');
    await prisma.fuelTank.update({ where: { id: s.tank.id }, data: { isActive: true } });
    for (const bad of [{ quantityLitres: 0 }, { quantityLitres: -1 }, { unitCost: -5 }, { invoiceReference: '' }, { deliveredAt: 'yesterday' }]) {
      expect((await post(s.owner.token, body(s, bad))).status).toBe(400);
    }
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
    expect((await post(s.owner.token, body(s, { deliveredAt: future }))).body.error.code).toBe('INVALID_DATE');
    expect((await tankQty(s.tank.id)).toString()).toBe('500');
  });

  it('rejects a duplicate invoice for the same supplier', async () => {
    const s = await station();
    expect((await post(s.owner.token, body(s, { quantityLitres: 50 }))).status).toBe(201);
    const dup = await post(s.owner.token, body(s, { quantityLitres: 50 }));
    expect(dup.status).toBe(409);
    expect((await tankQty(s.tank.id)).toString()).toBe('550');
  });

  it('lists and filters deliveries; attendants are forbidden', async () => {
    const s = await station();
    await post(s.owner.token, body(s, { quantityLitres: 10, invoiceReference: 'AAA-1' }));
    await post(s.owner.token, body(s, { quantityLitres: 10, invoiceReference: 'BBB-2' }));
    const res = await api().get('/api/deliveries?search=bbb').set(auth(s.manager.token));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta.total).toBe(1);
    expect((await api().get('/api/deliveries').set(auth(s.attendant.token))).status).toBe(403);
  });
});
