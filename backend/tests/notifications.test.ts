import { beforeEach, describe, expect, it } from 'vitest';
import { activeShift, api, auth, notificationsOf, prisma, resetDb, sell, station } from './helpers';

beforeEach(resetDb);

const lowStock = (userId: string) => notificationsOf(userId, 'LOW_STOCK');

describe('low-stock notifications', () => {
  it('notifies owners and managers (not attendants) when a sale pushes a tank to its threshold', async () => {
    const s = await station({ qty: 200, threshold: 100 });
    await activeShift(s);
    expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 50 })).status).toBe(201); // 150 > 100: still normal
    expect(await lowStock(s.manager.user.id)).toHaveLength(0);

    expect((await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 50 })).status).toBe(201); // 100 <= 100: low
    for (const u of [s.owner, s.manager]) {
      const n = await lowStock(u.user.id);
      expect(n).toHaveLength(1);
      expect(n[0]).toMatchObject({ relatedEntityType: 'TANK', relatedEntityId: s.tank.id, isRead: false });
    }
    expect(await lowStock(s.attendant.user.id)).toHaveLength(0);
  });

  it('does not repeat the notification while the tank stays low', async () => {
    const s = await station({ qty: 120, threshold: 100 });
    await activeShift(s);
    for (let i = 0; i < 4; i++) await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 }); // 110, 100(low), 90, 80
    expect(await lowStock(s.manager.user.id)).toHaveLength(1);
    expect(await lowStock(s.owner.user.id)).toHaveLength(1);
  });

  it('does not repeat under concurrent sales either', async () => {
    const s = await station({ qty: 300, threshold: 100 });
    await activeShift(s);
    await Promise.all(Array.from({ length: 6 }, () => sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 40 })));
    expect(await lowStock(s.manager.user.id)).toHaveLength(1);
  });

  it('notifies again after stock recovers above the threshold and then drops low again', async () => {
    const s = await station({ qty: 105, threshold: 100 });
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 }); // 95: low -> notification #1
    expect(await lowStock(s.manager.user.id)).toHaveLength(1);
    expect((await prisma.fuelTank.findUniqueOrThrow({ where: { id: s.tank.id } })).lowStockAlerted).toBe(true);

    const delivery = await api()
      .post('/api/deliveries')
      .set(auth(s.manager.token))
      .send({ supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: 400, unitCost: 1600, invoiceReference: 'R-1', deliveredAt: new Date().toISOString() });
    expect(delivery.status).toBe(201); // 495: recovered
    expect((await prisma.fuelTank.findUniqueOrThrow({ where: { id: s.tank.id } })).lowStockAlerted).toBe(false);
    expect(await lowStock(s.manager.user.id)).toHaveLength(1); // delivery itself adds no low-stock notice

    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 400 }); // 95: low again -> notification #2
    expect(await lowStock(s.manager.user.id)).toHaveLength(2);
    expect(await lowStock(s.owner.user.id)).toHaveLength(2);
  });

  it('notifies when a tank is created already low, and re-evaluates when the threshold changes', async () => {
    const s = await station({ qty: 500, threshold: 100 });
    const created = await api()
      .post('/api/tanks')
      .set(auth(s.owner.token))
      .send({ name: 'Tank B', fuelTypeId: s.petrol.id, capacityLitres: 1000, currentQuantityLitres: 50, lowStockThresholdLitres: 100 });
    expect(created.status).toBe(201);
    expect(created.body.data.stockStatus).toBe('LOW_STOCK');
    expect(await lowStock(s.manager.user.id)).toHaveLength(1);

    await api().patch(`/api/tanks/${s.tank.id}`).set(auth(s.owner.token)).send({ lowStockThresholdLitres: 600 });
    expect(await lowStock(s.manager.user.id)).toHaveLength(2);
  });

  it('reports stock status consistently: EMPTY / LOW_STOCK / NORMAL', async () => {
    const s = await station({ qty: 0, threshold: 100 });
    const get = async () => (await api().get(`/api/tanks/${s.tank.id}`).set(auth(s.owner.token))).body.data.stockStatus;
    expect(await get()).toBe('EMPTY');
    for (const [qty, expected] of [[100, 'LOW_STOCK'], [100.001, 'NORMAL'], [1, 'LOW_STOCK']] as const) {
      await prisma.fuelTank.update({ where: { id: s.tank.id }, data: { currentQuantityLitres: qty } });
      expect(await get()).toBe(expected);
    }
  });

  it('the database itself refuses negative or over-capacity stock', async () => {
    const s = await station();
    await expect(prisma.fuelTank.update({ where: { id: s.tank.id }, data: { currentQuantityLitres: -1 } })).rejects.toThrow();
    await expect(prisma.fuelTank.update({ where: { id: s.tank.id }, data: { currentQuantityLitres: 1000.001 } })).rejects.toThrow();
  });
});

describe('notification inbox', () => {
  async function seedInbox() {
    const s = await station();
    const mk = (type: 'LOW_STOCK' | 'FUEL_DELIVERY', isRead = false) =>
      prisma.notification.create({ data: { recipientUserId: s.manager.user.id, type, title: 't', message: 'm', isRead } });
    const a = await mk('LOW_STOCK');
    await mk('FUEL_DELIVERY');
    await mk('FUEL_DELIVERY', true);
    const foreign = await prisma.notification.create({ data: { recipientUserId: s.attendant.user.id, type: 'SHIFT_ENDED', title: 'x', message: 'private' } });
    return { s, a, foreign };
  }

  it('lists, filters read/unread, paginates and counts unread', async () => {
    const { s } = await seedInbox();
    const h = auth(s.manager.token);
    expect((await api().get('/api/notifications').set(h)).body.meta.total).toBe(3);
    expect((await api().get('/api/notifications?read=unread').set(h)).body.data).toHaveLength(2);
    expect((await api().get('/api/notifications?read=read').set(h)).body.data).toHaveLength(1);
    expect((await api().get('/api/notifications?type=LOW_STOCK').set(h)).body.data).toHaveLength(1);
    expect((await api().get('/api/notifications?pageSize=1&page=2').set(h)).body.meta).toMatchObject({ page: 2, totalPages: 3 });
    expect((await api().get('/api/notifications/unread-count').set(h)).body.data.count).toBe(2);
  });

  it('marks one as read (persisted, idempotent) and then all as read', async () => {
    const { s, a } = await seedInbox();
    const h = auth(s.manager.token);
    const first = await api().patch(`/api/notifications/${a.id}/read`).set(h);
    expect(first.status).toBe(200);
    expect(first.body.data.isRead).toBe(true);
    expect(first.body.data.readAt).toBeTruthy();
    expect((await api().patch(`/api/notifications/${a.id}/read`).set(h)).status).toBe(200);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: a.id } })).isRead).toBe(true);
    expect((await api().get('/api/notifications/unread-count').set(h)).body.data.count).toBe(1);

    const all = await api().patch('/api/notifications/read-all').set(h);
    expect(all.body.data.updated).toBe(1);
    expect((await api().get('/api/notifications/unread-count').set(h)).body.data.count).toBe(0);
  });

  it("never exposes or modifies another user's notifications", async () => {
    const { s, foreign } = await seedInbox();
    const h = auth(s.manager.token);
    expect((await api().patch(`/api/notifications/${foreign.id}/read`).set(h)).status).toBe(404);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: foreign.id } })).isRead).toBe(false);
    await api().patch('/api/notifications/read-all').set(h);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: foreign.id } })).isRead).toBe(false);
    const mine = await api().get('/api/notifications').set(auth(s.attendant.token));
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].id).toBe(foreign.id);
  });

  it('a successful sale notifies only the selling attendant; a failed one notifies nobody', async () => {
    const s = await station({ qty: 30, threshold: 5 });
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 100 }); // fails: insufficient
    expect(await prisma.notification.count()).toBe(0);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });
    expect(await notificationsOf(s.attendant.user.id, 'SALE_RECORDED')).toHaveLength(1);
    expect(await notificationsOf(s.manager.user.id, 'SALE_RECORDED')).toHaveLength(0);
  });
});
