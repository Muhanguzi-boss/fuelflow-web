/**
 * OVERALL SYSTEM TESTS - end-to-end workflows driven only through the public HTTP API (as the web client would use it).
 * The only shortcut is creating the first OWNER and MANAGER rows directly (there is no public sign-up by design).
 * IDs: ST-001 .. ST-005 (functional workflows), ST-017 (reliability).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { api, auth, D, makeUser, notificationsOf, PASSWORD, prisma, resetDb } from '../helpers';

beforeEach(resetDb);

const HOUR = 3_600_000;
const get = (path: string, token: string) => api().get(path).set(auth(token));
const post = (path: string, token: string, body: unknown = {}) => api().post(path).set(auth(token)).send(body as object);
const login = async (identifier: string, password = PASSWORD) => {
  const r = await api().post('/api/auth/login').send({ identifier, password });
  expect(r.status, `login ${identifier}`).toBe(200);
  return r.body.data.token as string;
};
const shiftWindow = () => ({ scheduledStartAt: new Date(Date.now() - HOUR).toISOString(), scheduledEndAt: new Date(Date.now() + 7 * HOUR).toISOString() });

/** Owner builds a station through the API and hires one attendant. */
async function bootstrap(opts: { quantity?: number; threshold?: number } = {}) {
  const owner = await makeUser('OWNER');
  const manager = await makeUser('MANAGER');
  const ot = await login(owner.user.username);
  const mt = await login(manager.user.username);
  const fuel = (await post('/api/fuel-types', ot, { name: 'Super Petrol', code: 'SPT', currentUnitPrice: 1900 })).body.data;
  const tank = (await post('/api/tanks', ot, { name: 'Main Tank', fuelTypeId: fuel.id, capacityLitres: 5000, currentQuantityLitres: opts.quantity ?? 600, lowStockThresholdLitres: opts.threshold ?? 200 })).body.data;
  const pump = (await post('/api/pumps', ot, { pumpNumber: 1, tankId: tank.id })).body.data;
  const supplier = (await post('/api/suppliers', mt, { name: 'Rubis Energy Rwanda', phone: '0788000111', contactPerson: 'Jean Claude' })).body.data;
  const hire = await post('/api/staff', ot, { fullName: 'Alice Uwase', username: 'alice', email: 'alice@test.dev', password: 'Alice1234', role: 'ATTENDANT' });
  expect(hire.status).toBe(201);
  const attendant = hire.body.data;
  const at = await login('alice', 'Alice1234');
  return { owner, manager, ot, mt, at, fuel, tank, pump, supplier, attendant };
}
type Env = Awaited<ReturnType<typeof bootstrap>>;

const delivery = (e: Env, qty: number, invoice: string) =>
  post('/api/deliveries', e.mt, { supplierId: e.supplier.id, tankId: e.tank.id, fuelTypeId: e.fuel.id, quantityLitres: qty, unitCost: 1500, invoiceReference: invoice, deliveredAt: new Date(Date.now() - 60_000).toISOString() });
const sale = (e: Env, quantityLitres: number | string, paymentMethod = 'CASH') => post('/api/sales', e.at, { pumpId: e.pump.id, quantityLitres, paymentMethod });

describe('end-to-end workflows', () => {
  it('ST-001 a complete operating day: set-up -> shift -> sales -> delivery -> close -> reconcile -> reports, notifications and stock agree', async () => {
    const e = await bootstrap();
    const shift = (await post('/api/shifts', e.mt, { attendantId: e.attendant.id, ...shiftWindow() })).body.data;
    expect((await post(`/api/shifts/${shift.id}/start`, e.at, { openingMeterReading: 10000 })).body.data.status).toBe('ACTIVE');

    const sales = [await sale(e, 20, 'CASH'), await sale(e, '15.5', 'MOBILE_MONEY')];
    const received = await delivery(e, 400, 'RUB-0001'); // fuel arrives mid-shift
    sales.push(await sale(e, 8, 'CARD'), await sale(e, 30, 'CASH'));
    expect(sales.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(received.status).toBe(201);
    expect(new Set(sales.map((r) => r.body.data.saleReference)).size).toBe(4); // unique receipt numbers

    const receipt = await get(`/api/sales/${sales[0].body.data.id}`, e.at); // attendant opens own receipt
    expect(receipt.body.data).toMatchObject({ totalAmount: '38000', unitPriceAtSale: '1900', paymentMethod: 'CASH' });

    const ended = await post(`/api/shifts/${shift.id}/end`, e.at, { closingMeterReading: 10073.5 });
    expect(ended.body.data).toMatchObject({ status: 'CLOSED', totalLitresSold: '73.5', totalSalesAmount: '139650', litresDiscrepancy: '0', salesCount: 4 });
    expect((await get('/api/dashboard/summary', e.mt)).body.data.shiftsAwaitingReconciliation).toBe(1);

    const rec = await post(`/api/shifts/${shift.id}/reconcile`, e.mt, {});
    expect(rec.body.data.status).toBe('RECONCILED');

    // stock: 600 + 400 - 73.5
    expect((await get(`/api/tanks/${e.tank.id}`, e.mt)).body.data.currentQuantityLitres).toBe('926.5');
    const reports = {
      sales: (await get('/api/reports/sales', e.mt)).body.totals,
      shifts: (await get('/api/reports/shifts', e.mt)).body.totals,
      deliveries: (await get('/api/reports/deliveries', e.mt)).body.totals,
      summary: (await get('/api/reports/sales/summary', e.mt)).body.data,
    };
    expect(reports.sales).toMatchObject({ salesCount: 4, litres: '73.5', revenue: '139650' });
    expect(reports.shifts).toMatchObject({ closedShifts: 1, litres: '73.5', revenue: '139650' });
    expect(reports.deliveries).toMatchObject({ deliveries: 1, litres: '400', cost: '600000' });
    expect(reports.summary.byPaymentMethod.map((p: { paymentMethod: string; revenue: string }) => `${p.paymentMethod}:${p.revenue}`).sort()).toEqual(['CARD:15200', 'CASH:95000', 'MOBILE_MONEY:29450']);
    expect((await get('/api/dashboard/summary', e.mt)).body.data.shiftsAwaitingReconciliation).toBe(0);

    // notifications reached the right people
    const count = async (id: string, type: Parameters<typeof notificationsOf>[1]) => (await notificationsOf(id, type)).length;
    expect([await count(e.owner.user.id, 'SHIFT_STARTED'), await count(e.owner.user.id, 'FUEL_DELIVERY'), await count(e.owner.user.id, 'SHIFT_RECONCILIATION')]).toEqual([1, 1, 2]);
    expect([await count(e.manager.user.id, 'SHIFT_STARTED'), await count(e.manager.user.id, 'FUEL_DELIVERY'), await count(e.manager.user.id, 'SHIFT_RECONCILIATION')]).toEqual([1, 1, 1]);
    expect([await count(e.attendant.id, 'SALE_RECORDED'), await count(e.attendant.id, 'SHIFT_ENDED'), await count(e.attendant.id, 'SHIFT_RECONCILIATION')]).toEqual([4, 1, 1]);

    // the attendant clears their inbox
    const unread = (await get('/api/notifications/unread-count', e.at)).body.data.count;
    expect(unread).toBe(6);
    expect((await api().patch('/api/notifications/read-all').set(auth(e.at))).body.data.updated).toBe(6);
    expect((await get('/api/notifications/unread-count', e.at)).body.data.count).toBe(0);
  });

  it('ST-002 low-stock lifecycle: sale crosses the threshold -> manager alerted -> reads it -> delivery restores stock -> dashboard clears', async () => {
    const e = await bootstrap({ quantity: 250, threshold: 200 });
    const shift = (await post('/api/shifts', e.mt, { attendantId: e.attendant.id, ...shiftWindow() })).body.data;
    await post(`/api/shifts/${shift.id}/start`, e.at, { openingMeterReading: 0 });
    expect((await get('/api/dashboard/summary', e.mt)).body.data.lowStockTanks).toHaveLength(0);

    expect((await sale(e, 60)).status).toBe(201); // 190 <= 200
    expect((await get('/api/notifications/unread-count', e.mt)).body.data.count).toBe(2); // shift started + low stock
    const low = (await get('/api/notifications?type=LOW_STOCK', e.mt)).body.data;
    expect(low).toHaveLength(1);
    expect(low[0]).toMatchObject({ isRead: false, relatedEntityType: 'TANK', relatedEntityId: e.tank.id });
    expect((await get('/api/dashboard/summary', e.mt)).body.data.lowStockTanks[0]).toMatchObject({ name: 'Main Tank', stockStatus: 'LOW_STOCK' });

    expect((await api().patch(`/api/notifications/${low[0].id}/read`).set(auth(e.mt))).body.data.isRead).toBe(true);
    expect((await get('/api/notifications?read=unread&type=LOW_STOCK', e.mt)).body.data).toHaveLength(0);

    expect((await delivery(e, 1000, 'RUB-LOW')).status).toBe(201);
    expect((await get('/api/dashboard/summary', e.mt)).body.data.lowStockTanks).toHaveLength(0);
    expect((await sale(e, 100)).status).toBe(201);
    expect((await get('/api/notifications?type=LOW_STOCK', e.mt)).body.data).toHaveLength(1); // still just the first alert
  });

  it('ST-003 staff lifecycle: hire -> sign in -> work a shift -> deactivation blocked while active -> deactivate -> access revoked', async () => {
    const e = await bootstrap();
    const shift = (await post('/api/shifts', e.mt, { attendantId: e.attendant.id, ...shiftWindow() })).body.data;
    await post(`/api/shifts/${shift.id}/start`, e.at, { openingMeterReading: 5 });
    expect((await sale(e, 10)).status).toBe(201);

    const blocked = await api().patch(`/api/staff/${e.attendant.id}`).set(auth(e.ot)).send({ isActive: false });
    expect([blocked.status, blocked.body.error.code]).toEqual([422, 'ACTIVE_SHIFT']);
    await post(`/api/shifts/${shift.id}/end`, e.at, { closingMeterReading: 15 });
    expect((await api().patch(`/api/staff/${e.attendant.id}`).set(auth(e.ot)).send({ isActive: false })).status).toBe(200);

    expect((await get('/api/auth/me', e.at)).status).toBe(401); // token dead at once
    expect((await api().post('/api/auth/login').send({ identifier: 'alice', password: 'Alice1234' })).status).toBe(403);
    const again = await post('/api/shifts', e.mt, { attendantId: e.attendant.id, scheduledStartAt: new Date(Date.now() + 24 * HOUR).toISOString(), scheduledEndAt: new Date(Date.now() + 30 * HOUR).toISOString() });
    expect([again.status, again.body.error.code]).toEqual([422, 'INVALID_ATTENDANT']);
    expect((await get('/api/sales', e.ot)).body.meta.total).toBe(1); // history preserved
  });

  it('ST-004 meter discrepancy: a shift whose meter shows 5 L more than recorded sales needs an explanatory note to reconcile', async () => {
    const e = await bootstrap();
    const shift = (await post('/api/shifts', e.mt, { attendantId: e.attendant.id, ...shiftWindow() })).body.data;
    await post(`/api/shifts/${shift.id}/start`, e.at, { openingMeterReading: 2000 });
    await sale(e, 25);
    const ended = await post(`/api/shifts/${shift.id}/end`, e.at, { closingMeterReading: 2030 }); // 30 L on the meter, 25 L recorded
    expect(ended.body.data).toMatchObject({ litresDiscrepancy: '5', meterLitres: '30', totalLitresSold: '25' });

    const noNote = await post(`/api/shifts/${shift.id}/reconcile`, e.mt, {});
    expect([noNote.status, noNote.body.error.code, noNote.body.error.details.litresDiscrepancy]).toEqual([422, 'NOTE_REQUIRED', '5']);
    const done = await post(`/api/shifts/${shift.id}/reconcile`, e.mt, { note: 'Pump calibration check; 5 L returned to tank' });
    expect(done.status).toBe(200);
    expect(done.body.data.reconciliation).toMatchObject({ litresDiscrepancy: '5', reconciliationNote: 'Pump calibration check; 5 L returned to tank' });
    const msg = (await notificationsOf(e.attendant.id, 'SHIFT_RECONCILIATION')).map((n) => n.message).join(' ');
    expect(msg).toContain('discrepancy 5 L');
  });

  it('ST-005 CSV export: matches the report, starts with a UTF-8 BOM, uses CRLF, and neutralises a formula-like attendant name', async () => {
    const e = await bootstrap();
    await prisma.user.update({ where: { id: e.attendant.id }, data: { fullName: '=HYPERLINK("http://evil","click")' } });
    const shift = (await post('/api/shifts', e.mt, { attendantId: e.attendant.id, ...shiftWindow() })).body.data;
    await post(`/api/shifts/${shift.id}/start`, e.at, { openingMeterReading: 0 });
    for (const q of [10, '2.5', 7]) await sale(e, q);

    const res = await get('/api/reports/sales/export', e.mt);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="fuelflow-sales-\d{4}-\d{2}-\d{2}\.csv"$/);
    const text = res.text;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).split('\r\n').filter(Boolean);
    expect(lines[0]).toBe('Reference,Date (UTC),Attendant,Pump,Fuel,Litres,Unit price (RWF),Total (RWF),Payment method');
    expect(lines).toHaveLength(4);
    const totals = lines.slice(1).map((l) => D(l.split(',').slice(-2)[0]));
    expect(totals.reduce((a, b) => a.add(b), D(0)).toString()).toBe((await get('/api/reports/sales', e.mt)).body.totals.revenue); // 37,050 RWF
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://evil"",""click"")"`);
    expect((await get('/api/reports/sales/export', e.at)).status).toBe(403); // attendants cannot export
  });

  it('ST-017 RELIABILITY: eight simultaneous retries of the same sale (same idempotency key) record exactly one sale and deduct stock once', async () => {
    const e = await bootstrap({ quantity: 500 });
    const shift = (await post('/api/shifts', e.mt, { attendantId: e.attendant.id, ...shiftWindow() })).body.data;
    await post(`/api/shifts/${shift.id}/start`, e.at, { openingMeterReading: 0 });
    const body = { pumpId: e.pump.id, quantityLitres: 10, paymentMethod: 'CASH', idempotencyKey: 'retry-key-0001' };
    const results = await Promise.all(Array.from({ length: 8 }, () => post('/api/sales', e.at, body)));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 200 || s === 409)).toHaveLength(7); // replays (or a documented duplicate conflict)
    expect(statuses.some((s) => s >= 500)).toBe(false);
    expect(await prisma.sale.count()).toBe(1);
    expect((await get(`/api/tanks/${e.tank.id}`, e.mt)).body.data.currentQuantityLitres).toBe('490');
  });
});
