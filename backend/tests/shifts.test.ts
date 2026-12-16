import { beforeEach, describe, expect, it } from 'vitest';
import { api, auth, notificationsOf, prisma, resetDb, sell, station } from './helpers';

beforeEach(resetDb);

type S = Awaited<ReturnType<typeof station>>;
const hour = 3_600_000;
const window = (fromH: number, toH: number) => ({
  scheduledStartAt: new Date(Date.now() + fromH * hour).toISOString(),
  scheduledEndAt: new Date(Date.now() + toH * hour).toISOString(),
});
const assign = (s: S, attendantId = s.attendant.user.id, w = window(0, 8)) =>
  api().post('/api/shifts').set(auth(s.manager.token)).send({ attendantId, ...w });
const start = (token: string, id: string, openingMeterReading: number | string = 1000) =>
  api().post(`/api/shifts/${id}/start`).set(auth(token)).send({ openingMeterReading });
const end = (token: string, id: string, closingMeterReading: number | string) =>
  api().post(`/api/shifts/${id}/end`).set(auth(token)).send({ closingMeterReading });
const reconcile = (token: string, id: string, note?: string) => api().post(`/api/shifts/${id}/reconcile`).set(auth(token)).send({ note });

describe('shift assignment', () => {
  it('managers and owners assign attendants; attendants cannot', async () => {
    const s = await station();
    const res = await assign(s);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'SCHEDULED', attendant: { id: s.attendant.user.id } });
    expect((await api().post('/api/shifts').set(auth(s.owner.token)).send({ attendantId: s.attendant2.user.id, ...window(0, 8) })).status).toBe(201);
    expect((await api().post('/api/shifts').set(auth(s.attendant.token)).send({ attendantId: s.attendant.user.id, ...window(20, 28) })).status).toBe(403);
  });

  it('rejects overlapping windows, bad windows, non-attendants and inactive attendants', async () => {
    const s = await station();
    expect((await assign(s)).status).toBe(201);
    expect((await assign(s, s.attendant.user.id, window(4, 12))).body.error.code).toBe('SHIFT_OVERLAP');
    expect((await assign(s, s.attendant.user.id, window(8, 16))).status).toBe(201); // back-to-back is fine
    expect((await assign(s, s.attendant.user.id, window(30, 20))).body.error.code).toBe('INVALID_WINDOW');
    expect((await assign(s, s.manager.user.id, window(40, 48))).body.error.code).toBe('INVALID_ATTENDANT');
    await prisma.user.update({ where: { id: s.attendant2.user.id }, data: { isActive: false } });
    expect((await assign(s, s.attendant2.user.id, window(40, 48))).body.error.code).toBe('INVALID_ATTENDANT');
  });

  it('a cancelled shift no longer blocks the time slot', async () => {
    const s = await station();
    const a = await assign(s);
    expect((await api().post(`/api/shifts/${a.body.data.id}/cancel`).set(auth(s.manager.token))).body.data.status).toBe('CANCELLED');
    expect((await assign(s)).status).toBe(201);
  });
});

describe('shift lifecycle', () => {
  it('start -> sell -> end freezes totals and notifies the right people', async () => {
    const s = await station();
    const id = (await assign(s)).body.data.id;

    const started = await start(s.attendant.token, id, 5000);
    expect(started.status).toBe(200);
    expect(started.body.data).toMatchObject({ status: 'ACTIVE', openingMeterReading: '5000' });
    expect(started.body.data.startedAt).toBeTruthy();
    for (const u of [s.owner, s.manager]) expect(await notificationsOf(u.user.id, 'SHIFT_STARTED')).toHaveLength(1);

    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 20 });
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10.5, paymentMethod: 'CARD' });

    const live = await api().get('/api/shifts/current').set(auth(s.attendant.token));
    expect(live.body.data).toMatchObject({ id, totalLitresSold: '30.5', totalSalesAmount: '56425', salesCount: 2 });

    const ended = await end(s.attendant.token, id, 5030.5);
    expect(ended.status).toBe(200);
    expect(ended.body.data).toMatchObject({ status: 'CLOSED', closingMeterReading: '5030.5', totalLitresSold: '30.5', totalSalesAmount: '56425', litresDiscrepancy: '0' });
    expect(ended.body.data.endedAt).toBeTruthy();
    expect((await api().get('/api/shifts/current').set(auth(s.attendant.token))).body.data).toBeNull();

    for (const u of [s.owner, s.manager]) {
      const n = await notificationsOf(u.user.id, 'SHIFT_RECONCILIATION');
      expect(n).toHaveLength(1);
      expect(n[0].title).toMatch(/ready for reconciliation/i);
    }
    expect(await notificationsOf(s.attendant.user.id, 'SHIFT_ENDED')).toHaveLength(1);
  });

  it('enforces valid transitions and is safe to retry', async () => {
    const s = await station();
    const id = (await assign(s)).body.data.id;
    const code = (r: { body: { error: { code: string } } }) => r.body.error.code;

    expect(code(await end(s.attendant.token, id, 10))).toBe('INVALID_TRANSITION'); // SCHEDULED -> CLOSED
    expect(code(await reconcile(s.manager.token, id))).toBe('INVALID_TRANSITION'); // SCHEDULED -> RECONCILED
    expect((await start(s.attendant.token, id)).status).toBe(200);
    expect(code(await start(s.attendant.token, id))).toBe('INVALID_TRANSITION'); // retry of start
    expect(code(await api().post(`/api/shifts/${id}/cancel`).set(auth(s.manager.token)))).toBe('INVALID_TRANSITION'); // ACTIVE -> CANCELLED
    expect(code(await reconcile(s.manager.token, id))).toBe('INVALID_TRANSITION'); // ACTIVE -> RECONCILED
    expect((await end(s.attendant.token, id, 1000)).status).toBe(200);
    expect(code(await end(s.attendant.token, id, 1000))).toBe('INVALID_TRANSITION'); // retry of end
    expect(code(await start(s.attendant.token, id))).toBe('INVALID_TRANSITION'); // CLOSED -> ACTIVE
    expect((await reconcile(s.manager.token, id)).status).toBe(200);
    expect(code(await start(s.attendant.token, id))).toBe('INVALID_TRANSITION'); // RECONCILED -> ACTIVE
    expect(code(await end(s.attendant.token, id, 1000))).toBe('INVALID_TRANSITION');
    expect((await prisma.shift.findUniqueOrThrow({ where: { id } })).status).toBe('RECONCILED');

    const cancelled = (await assign(s, s.attendant.user.id, window(30, 38))).body.data.id;
    await api().post(`/api/shifts/${cancelled}/cancel`).set(auth(s.manager.token));
    expect(code(await start(s.attendant.token, cancelled))).toBe('INVALID_TRANSITION'); // CANCELLED -> ACTIVE
  });

  it('only the assigned attendant can start/end, and only one shift can be active at a time', async () => {
    const s = await station();
    const first = (await assign(s)).body.data.id;
    const second = (await assign(s, s.attendant.user.id, window(9, 17))).body.data.id;
    expect((await start(s.attendant2.token, first)).status).toBe(404);
    expect((await start(s.manager.token, first)).status).toBe(403);
    expect((await start(s.attendant.token, first)).status).toBe(200);
    expect((await end(s.attendant2.token, first, 2000)).status).toBe(404);

    const blocked = await start(s.attendant.token, second);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('SHIFT_ALREADY_ACTIVE');
    // concurrent starts of two scheduled shifts: exactly one wins (partial unique index + guarded update)
    await end(s.attendant.token, first, 1000);
    const third = (await assign(s, s.attendant.user.id, window(20, 28))).body.data.id;
    const [r1, r2] = await Promise.all([start(s.attendant.token, second), start(s.attendant.token, third)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    expect(await prisma.shift.count({ where: { attendantId: s.attendant.user.id, status: 'ACTIVE' } })).toBe(1);
  });

  it('a deactivated attendant cannot start a shift', async () => {
    const s = await station();
    const id = (await assign(s)).body.data.id;
    await api().patch(`/api/staff/${s.attendant.user.id}`).set(auth(s.owner.token)).send({ isActive: false });
    expect((await start(s.attendant.token, id)).status).toBe(401);
  });

  it('validates meter readings: closing cannot be below opening', async () => {
    const s = await station();
    const id = (await assign(s)).body.data.id;
    await start(s.attendant.token, id, 1000);
    const bad = await end(s.attendant.token, id, 999.999);
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('INVALID_METER_READING');
    expect((await end(s.attendant.token, id, -1)).status).toBe(400);
    expect((await prisma.shift.findUniqueOrThrow({ where: { id } })).status).toBe('ACTIVE');
    expect((await start(s.attendant2.token, id, 'abc')).status).toBe(400);
  });
});

describe('reconciliation', () => {
  async function closedShift(s: S, meterExtra = 0) {
    const id = (await assign(s)).body.data.id;
    await start(s.attendant.token, id, 1000);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 25 });
    await end(s.attendant.token, id, 1025 + meterExtra);
    return id;
  }

  it('reconciles a closed shift, records who/when, and keeps history readable', async () => {
    const s = await station();
    const id = await closedShift(s);
    const res = await reconcile(s.manager.token, id, 'All good');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('RECONCILED');
    expect(res.body.data.reconciliation).toMatchObject({
      reconciledBy: { id: s.manager.user.id },
      reconciliationNote: 'All good',
      meterLitres: '25',
      recordedLitres: '25',
      litresDiscrepancy: '0',
      recordedAmount: '46250',
    });
    expect(res.body.data.reconciliation.reconciledAt).toBeTruthy();
    expect(res.body.data.sales).toHaveLength(1);
    expect(res.body.data.breakdown.byFuelType[0]).toMatchObject({ fuelType: 'Petrol', litres: '25', amount: '46250' });

    expect((await api().get(`/api/shifts/${id}`).set(auth(s.attendant.token))).body.data.sales).toHaveLength(1);
    expect(await notificationsOf(s.attendant.user.id, 'SHIFT_RECONCILIATION')).toHaveLength(1);
    expect(await notificationsOf(s.owner.user.id, 'SHIFT_RECONCILIATION')).toHaveLength(2); // "ready" + "reconciled"
    expect(await prisma.shiftReconciliation.count()).toBe(1);
  });

  it('prevents duplicate reconciliation, including concurrent requests', async () => {
    const s = await station();
    const id = await closedShift(s);
    const results = await Promise.all([reconcile(s.manager.token, id), reconcile(s.owner.token, id), reconcile(s.manager.token, id)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    expect(await prisma.shiftReconciliation.count()).toBe(1);
    const again = await reconcile(s.manager.token, id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_RECONCILED');
  });

  it('requires an explanatory note when meters disagree with recorded sales', async () => {
    const s = await station();
    const id = await closedShift(s, 3.5); // meter shows 28.5 L, sales show 25 L
    const detail = await api().get(`/api/shifts/${id}`).set(auth(s.manager.token));
    expect(detail.body.data).toMatchObject({ meterLitres: '28.5', litresDiscrepancy: '3.5' });

    const noNote = await reconcile(s.manager.token, id);
    expect(noNote.status).toBe(422);
    expect(noNote.body.error.code).toBe('NOTE_REQUIRED');
    expect((await prisma.shift.findUniqueOrThrow({ where: { id } })).status).toBe('CLOSED');

    const ok = await reconcile(s.manager.token, id, 'Calibration test pour of 3.5 L');
    expect(ok.status).toBe(200);
    expect(ok.body.data.reconciliation.litresDiscrepancy).toBe('3.5');
  });

  it('attendants cannot reconcile', async () => {
    const s = await station();
    const id = await closedShift(s);
    expect((await reconcile(s.attendant.token, id)).status).toBe(403);
  });
});
