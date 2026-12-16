/**
 * Development seed. Idempotent: reference data is upserted by unique keys, and the history block
 * (deliveries, shifts, sales, notifications) only runs when the database has no shifts yet.
 * DEV-ONLY credentials below are documented in the README; never run against production.
 */
import { Prisma, PrismaClient, type PaymentMethod } from '@prisma/client';
import bcrypt from 'bcryptjs';
import '../src/config/env';

const prisma = new PrismaClient();
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed known development credentials when NODE_ENV=production.');
  process.exit(1);
}

// Small deterministic PRNG so repeated seeding on a fresh DB always produces the same history.
let state = 20261030;
const rand = () => ((state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];

async function main() {
  const hash = (p: string) => bcrypt.hash(p, 10);

  // ---- users -------------------------------------------------------------
  const userDefs = [
    { fullName: 'Olivier Owner', username: 'owner', email: 'owner@fuelflow.test', role: 'OWNER', password: 'Owner@123' },
    { fullName: 'Mary Manager', username: 'manager', email: 'manager@fuelflow.test', role: 'MANAGER', password: 'Manager@123' },
    { fullName: 'Alice Attendant', username: 'attendant1', email: 'attendant1@fuelflow.test', role: 'ATTENDANT', password: 'Attendant@123' },
    { fullName: 'Brian Attendant', username: 'attendant2', email: 'attendant2@fuelflow.test', role: 'ATTENDANT', password: 'Attendant@123' },
  ] as const;
  const users: Record<string, { id: string }> = {};
  for (const u of userDefs) {
    const { password, ...data } = u;
    users[u.username] = await prisma.user.upsert({
      where: { username: u.username },
      update: {},
      create: { ...data, passwordHash: await hash(password) },
    });
  }

  // ---- fuel types, tanks, pumps -----------------------------------------
  const petrol = await prisma.fuelType.upsert({ where: { code: 'PET' }, update: {}, create: { name: 'Petrol', code: 'PET', currentUnitPrice: D(1850) } });
  const diesel = await prisma.fuelType.upsert({ where: { code: 'DSL' }, update: {}, create: { name: 'Diesel', code: 'DSL', currentUnitPrice: D(1830) } });

  const tankDefs = [
    { name: 'Tank 1', fuel: petrol, capacity: 20000, qty: 14500, threshold: 3000 },
    { name: 'Tank 2', fuel: petrol, capacity: 15000, qty: 2400, threshold: 3000 }, // low stock
    { name: 'Tank 3', fuel: diesel, capacity: 25000, qty: 18200, threshold: 4000 },
    { name: 'Tank 4', fuel: diesel, capacity: 10000, qty: 7500, threshold: 2000 },
  ];
  const tanks: Record<string, { id: string; fuelTypeId: string }> = {};
  for (const t of tankDefs) {
    tanks[t.name] = await prisma.fuelTank.upsert({
      where: { name: t.name },
      update: {},
      create: {
        name: t.name,
        fuelTypeId: t.fuel.id,
        capacityLitres: D(t.capacity),
        currentQuantityLitres: D(t.qty),
        lowStockThresholdLitres: D(t.threshold),
        lowStockAlerted: t.qty <= t.threshold,
      },
    });
  }

  const pumpDefs = [
    { n: 1, tank: 'Tank 1' },
    { n: 2, tank: 'Tank 1' },
    { n: 3, tank: 'Tank 2' },
    { n: 4, tank: 'Tank 3' },
    { n: 5, tank: 'Tank 3' },
    { n: 6, tank: 'Tank 4', status: 'OUT_OF_SERVICE' as const },
  ];
  const pumps = [];
  for (const p of pumpDefs) {
    pumps.push(
      await prisma.pump.upsert({
        where: { pumpNumber: p.n },
        update: {},
        create: { pumpNumber: p.n, tankId: tanks[p.tank].id, fuelTypeId: tanks[p.tank].fuelTypeId, status: p.status ?? 'ACTIVE' },
      }),
    );
  }

  const rubis = await prisma.supplier.upsert({
    where: { name: 'Rubis Energies Rwanda' },
    update: {},
    create: { name: 'Rubis Energies Rwanda', contactPerson: 'Jean Claude Habimana', phone: '+250788100200', email: 'sales@rubis.example', address: 'KG 7 Ave, Kigali' },
  });
  const gasabo = await prisma.supplier.upsert({
    where: { name: 'Gasabo Fuel Distributors' },
    update: {},
    create: { name: 'Gasabo Fuel Distributors', contactPerson: 'Aline Uwase', phone: '+250788300400', email: 'orders@gasabo-fuel.example', address: 'Gasabo District, Kigali' },
  });

  // ---- history (only once) -------------------------------------------------
  if ((await prisma.shift.count()) > 0) {
    console.log('History already present: reference data refreshed, history left untouched.');
    return;
  }

  const now = Date.now();
  const owner = users.owner.id;
  const manager = users.manager.id;
  const managers = [owner, manager];

  const deliveries = [
    { supplier: rubis, tank: 'Tank 1', litres: 8000, cost: 1620, invoice: 'RUB-2026-0412', daysAgo: 6 },
    { supplier: gasabo, tank: 'Tank 3', litres: 10000, cost: 1600, invoice: 'GFD-7781', daysAgo: 4 },
    { supplier: rubis, tank: 'Tank 4', litres: 5000, cost: 1605, invoice: 'RUB-2026-0431', daysAgo: 2 },
  ];
  for (const d of deliveries) {
    const t = tanks[d.tank];
    const created = await prisma.fuelDelivery.create({
      data: {
        supplierId: d.supplier.id,
        tankId: t.id,
        fuelTypeId: t.fuelTypeId,
        quantityLitres: D(d.litres),
        unitCost: D(d.cost),
        totalCost: D(d.litres).mul(d.cost),
        invoiceReference: d.invoice,
        deliveredAt: new Date(now - d.daysAgo * DAY),
        recordedByUserId: manager,
      },
    });
    if (d.daysAgo === 2) {
      await prisma.notification.createMany({
        data: managers.map((recipientUserId) => ({
          recipientUserId,
          type: 'FUEL_DELIVERY' as const,
          title: 'Fuel delivery received',
          message: `${d.litres} L of Diesel from ${d.supplier.name} added to ${d.tank} (invoice ${d.invoice}).`,
          relatedEntityType: 'DELIVERY',
          relatedEntityId: created.id,
          createdAt: new Date(now - 2 * DAY),
        })),
      });
    }
  }

  // Past shifts, alternating attendants, 6..1 days ago; the most recent is CLOSED (awaiting reconciliation).
  const attendants = [users.attendant1.id, users.attendant2.id];
  const priceOf = (fuelTypeId: string) => (fuelTypeId === petrol.id ? D(1850) : D(1830));
  const payments: PaymentMethod[] = ['CASH', 'CASH', 'MOBILE_MONEY', 'CARD'];
  const activePumps = pumps.filter((p) => p.status === 'ACTIVE');
  let meter = D(125000);
  let closedShiftId = '';
  let lastClosedAttendant = '';

  for (let i = 6; i >= 1; i--) {
    const attendantId = attendants[i % 2];
    const start = new Date(now - i * DAY);
    start.setUTCHours(4, 0, 0, 0); // 06:00 Kigali
    const end = new Date(start.getTime() + 8 * HOUR);
    const shift = await prisma.shift.create({
      data: {
        attendantId,
        assignedByUserId: manager,
        status: 'ACTIVE',
        scheduledStartAt: start,
        scheduledEndAt: end,
        startedAt: start,
        openingMeterReading: meter,
      },
    });

    let litres = D(0);
    let amount = D(0);
    const count = 6 + Math.floor(rand() * 5);
    for (let k = 0; k < count; k++) {
      const pump = pick(activePumps);
      const q = D(Math.round((10 + rand() * 50) * 10) / 10);
      const price = priceOf(pump.fuelTypeId);
      const total = q.mul(price).toDecimalPlaces(0, 4);
      litres = litres.add(q);
      amount = amount.add(total);
      await prisma.sale.create({
        data: {
          saleReference: `FF-${start.toISOString().slice(0, 10).replace(/-/g, '')}-S${String(i)}${String(k).padStart(2, '0')}`,
          shiftId: shift.id,
          pumpId: pump.id,
          fuelTypeId: pump.fuelTypeId,
          quantityLitres: q,
          unitPriceAtSale: price,
          totalAmount: total,
          paymentMethod: pick(payments),
          soldAt: new Date(start.getTime() + (k + 1) * (7 * HOUR / (count + 1))),
        },
      });
    }

    const isLatest = i === 1;
    const closing = meter.add(litres).add(isLatest ? D('4.5') : 0); // latest shift carries a small meter discrepancy
    meter = closing;
    await prisma.shift.update({
      where: { id: shift.id },
      data: {
        status: isLatest ? 'CLOSED' : 'RECONCILED',
        endedAt: end,
        closingMeterReading: closing,
        totalLitresSold: litres,
        totalSalesAmount: amount,
      },
    });
    if (!isLatest) {
      await prisma.shiftReconciliation.create({
        data: {
          shiftId: shift.id,
          reconciledByUserId: manager,
          meterLitres: litres,
          recordedLitres: litres,
          litresDiscrepancy: D(0),
          recordedAmount: amount,
          reconciliationNote: 'Cash and mobile money tallied with recorded sales.',
          reconciledAt: new Date(end.getTime() + HOUR),
        },
      });
    } else {
      closedShiftId = shift.id;
      lastClosedAttendant = attendantId;
    }
  }

  // Upcoming shifts so the attendants can start one straight away.
  const today = new Date();
  today.setUTCHours(4, 0, 0, 0);
  await prisma.shift.create({
    data: {
      attendantId: users.attendant1.id,
      assignedByUserId: manager,
      scheduledStartAt: new Date(Math.min(today.getTime(), now - HOUR)),
      scheduledEndAt: new Date(now + 7 * HOUR),
    },
  });
  await prisma.shift.create({
    data: {
      attendantId: users.attendant2.id,
      assignedByUserId: manager,
      scheduledStartAt: new Date(now + 20 * HOUR),
      scheduledEndAt: new Date(now + 28 * HOUR),
    },
  });

  // ---- notifications ------------------------------------------------------
  await prisma.notification.createMany({
    data: [
      ...managers.map((recipientUserId) => ({
        recipientUserId,
        type: 'LOW_STOCK' as const,
        title: 'Low stock: Tank 2',
        message: 'Tank 2 (Petrol) has 2400 L left; the alert threshold is 3000 L.',
        relatedEntityType: 'TANK',
        relatedEntityId: tanks['Tank 2'].id,
        createdAt: new Date(now - 5 * HOUR),
      })),
      ...managers.map((recipientUserId) => ({
        recipientUserId,
        type: 'SHIFT_RECONCILIATION' as const,
        title: 'Shift ready for reconciliation',
        message: 'A closed shift is waiting for review.',
        relatedEntityType: 'SHIFT',
        relatedEntityId: closedShiftId,
        createdAt: new Date(now - 20 * HOUR),
      })),
      {
        recipientUserId: lastClosedAttendant,
        type: 'SHIFT_ENDED' as const,
        title: 'Shift ended',
        message: 'Your previous shift is closed and awaiting reconciliation.',
        relatedEntityType: 'SHIFT',
        relatedEntityId: closedShiftId,
        createdAt: new Date(now - 20 * HOUR),
        isRead: true,
        readAt: new Date(now - 19 * HOUR),
      },
    ],
  });

  console.log('Seed complete.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
