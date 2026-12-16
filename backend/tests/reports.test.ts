import { beforeEach, describe, expect, it } from 'vitest';
import { activeShift, api, auth, D, prisma, resetDb, sell, station } from './helpers';

beforeEach(resetDb);

async function scenario() {
  const s = await station({ qty: 900, capacity: 1000, threshold: 50 });
  const shiftA = await activeShift(s, s.attendant, 0);
  const shiftB = await activeShift(s, s.attendant2, 0);
  // diesel tank + pump
  const dTank = await prisma.fuelTank.create({
    data: { name: 'Tank D', fuelTypeId: s.diesel.id, capacityLitres: D(1000), currentQuantityLitres: D(900), lowStockThresholdLitres: D(50) },
  });
  const dPump = await prisma.pump.create({ data: { pumpNumber: 2, tankId: dTank.id, fuelTypeId: s.diesel.id } });
  await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 }); // 18,500
  await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 5.5, paymentMethod: 'CARD' }); // 10,175
  await sell(s.attendant2.token, { pumpId: dPump.id, quantityLitres: 20, paymentMethod: 'MOBILE_MONEY' }); // 36,600
  return { s, shiftA, shiftB, dPump };
}

describe('reports', () => {
  it('sales report totals come from the database', async () => {
    const { s } = await scenario();
    const res = await api().get('/api/reports/sales').set(auth(s.manager.token));
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({ salesCount: 3, litres: '35.5', revenue: '65275' });
    expect(res.body.data).toHaveLength(3);

    const diesel = await api().get(`/api/reports/sales?fuelTypeId=${s.diesel.id}`).set(auth(s.owner.token));
    expect(diesel.body.totals).toEqual({ salesCount: 1, litres: '20', revenue: '36600' });
  });

  it('filters by date range using station-local days', async () => {
    const { s } = await scenario();
    const today = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() + 2 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
    expect((await api().get(`/api/reports/sales?from=${today}&to=${today}`).set(auth(s.manager.token))).body.totals.salesCount).toBe(3);
    expect((await api().get(`/api/reports/sales?from=${yesterday}&to=${yesterday}`).set(auth(s.manager.token))).body.totals.salesCount).toBe(0);
    expect((await api().get('/api/reports/sales?from=2026-13-99x').set(auth(s.manager.token))).status).toBe(400);
  });

  it('groups sales by fuel type, attendant and payment method', async () => {
    const { s } = await scenario();
    const res = (await api().get('/api/reports/sales/summary').set(auth(s.manager.token))).body.data;
    const byFuel = Object.fromEntries(res.byFuelType.map((r: { fuelType: string }) => [r.fuelType, r]));
    expect(byFuel.Petrol).toMatchObject({ salesCount: 2, litres: '15.5', revenue: '28675' });
    expect(byFuel.Diesel).toMatchObject({ salesCount: 1, litres: '20', revenue: '36600' });
    const byAtt = Object.fromEntries(res.byAttendant.map((r: { attendantId: string }) => [r.attendantId, r]));
    expect(byAtt[s.attendant.user.id]).toMatchObject({ salesCount: 2, revenue: '28675' });
    expect(byAtt[s.attendant2.user.id]).toMatchObject({ salesCount: 1, revenue: '36600' });
    expect(res.byAttendant[0].attendantId).toBe(s.attendant2.user.id); // sorted by revenue desc
    const pay = Object.fromEntries(res.byPaymentMethod.map((r: { paymentMethod: string }) => [r.paymentMethod, r]));
    expect(pay.CASH.revenue).toBe('18500');
    expect(pay.CARD.revenue).toBe('10175');
    expect(pay.MOBILE_MONEY.revenue).toBe('36600');
  });

  it('exports the sales report as CSV that matches the data and honours filters', async () => {
    const { s } = await scenario();
    const res = await api().get('/api/reports/sales/export').set(auth(s.owner.token));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="fuelflow-sales-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = res.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Reference,Date (UTC),Attendant,Pump,Fuel,Litres,Unit price (RWF),Total (RWF),Payment method');
    expect(lines).toHaveLength(4);
    const totals = lines.slice(1).map((l) => Number(l.split(',').at(-2)));
    expect(totals.reduce((a, b) => a + b, 0)).toBe(65275);

    const filtered = await api().get('/api/reports/sales/export?paymentMethod=CARD').set(auth(s.owner.token));
    expect(filtered.text.trim().split('\r\n')).toHaveLength(2);
    expect((await api().get('/api/reports/sales/export').set(auth(s.attendant.token))).status).toBe(403);
    expect((await api().get('/api/reports/sales/export')).status).toBe(401);
  });

  it('neutralises spreadsheet formula injection in CSV cells', async () => {
    const { s } = await scenario();
    await prisma.user.update({ where: { id: s.attendant.user.id }, data: { fullName: '=HYPERLINK("http://evil")' } });
    const csv = (await api().get('/api/reports/sales/export').set(auth(s.owner.token))).text;
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });

  it('inventory, deliveries and shift reports', async () => {
    const { s, shiftA } = await scenario();
    await api().post('/api/deliveries').set(auth(s.manager.token)).send({
      supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: 50, unitCost: 1600, invoiceReference: 'REP-1', deliveredAt: new Date().toISOString(),
    });
    const inv = (await api().get('/api/reports/inventory').set(auth(s.manager.token))).body.data;
    const petrol = inv.byFuelType.find((f: { fuelType: string }) => f.fuelType === 'Petrol');
    expect(petrol.quantityLitres).toBe('934.5'); // 900 - 15.5 + 50
    expect(inv.tanks).toHaveLength(2);

    const del = (await api().get('/api/reports/deliveries').set(auth(s.manager.token))).body;
    expect(del.totals).toEqual({ deliveries: 1, litres: '50', cost: '80000' });
    expect(del.bySupplier[0]).toMatchObject({ supplier: 'Test Supplier', litres: '50', cost: '80000' });

    await api().post(`/api/shifts/${shiftA.id}/end`).set(auth(s.attendant.token)).send({ closingMeterReading: 15.5 });
    const sh = (await api().get('/api/reports/shifts').set(auth(s.manager.token))).body;
    expect(sh.data).toHaveLength(2);
    expect(sh.totals).toEqual({ closedShifts: 1, litres: '15.5', revenue: '28675' });
  });

  it('dashboard figures match the records and are scoped by role', async () => {
    const { s } = await scenario();
    const mgr = (await api().get('/api/dashboard/summary').set(auth(s.manager.token))).body.data;
    expect(mgr.today).toEqual({ revenue: '65275', litres: '35.5', salesCount: 3 });
    expect(mgr.pumps).toEqual({ active: 2, outOfService: 0 });
    expect(mgr.activeShifts).toHaveLength(2);
    expect(mgr.recentSales).toHaveLength(3);
    expect(mgr.inventoryByFuelType).toHaveLength(2);

    const att = (await api().get('/api/dashboard/summary').set(auth(s.attendant.token))).body.data;
    expect(att.today).toEqual({ revenue: '28675', litres: '15.5', salesCount: 2 });
    expect(att.activeShift).toMatchObject({ amount: '28675', count: 2 });
    expect(att).not.toHaveProperty('inventoryByFuelType');
    expect(att.recentSales).toHaveLength(2);

    const chart = (await api().get('/api/dashboard/sales-chart').set(auth(s.manager.token))).body.data;
    expect(chart).toHaveLength(7);
    expect(chart.at(-1)).toMatchObject({ revenue: '65275', litres: '35.5', sales: 3 });
    expect(chart.slice(0, 6).every((d: { revenue: string }) => d.revenue === '0')).toBe(true);
    const attChart = (await api().get('/api/dashboard/sales-chart').set(auth(s.attendant.token))).body.data;
    expect(attChart.at(-1).revenue).toBe('28675');
  });
});
