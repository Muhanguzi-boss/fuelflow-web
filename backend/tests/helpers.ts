import bcrypt from 'bcryptjs';
import request from 'supertest';
import { Prisma, type Role } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { signToken } from '../src/middleware/auth';

export const app = createApp();
export { prisma };
export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export const PASSWORD = 'Password1';

const dbName = () => new URL(process.env.DATABASE_URL ?? '').pathname.replace('/', '');

/** Wipes every table. Hard-guarded so it can never touch a non-test database. */
export async function resetDb() {
  if (process.env.NODE_ENV !== 'test' || !dbName().endsWith('_test')) {
    throw new Error('resetDb() may only run against a *_test database');
  }
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "Notification","ShiftReconciliation","Sale","FuelDelivery","Shift","Pump","FuelTank","Supplier","FuelType","User" RESTART IDENTITY CASCADE',
  );
}

let counter = 0;
const uid = () => `${Date.now().toString(36)}${counter++}`;
const passwordHash = bcrypt.hashSync(PASSWORD, 4);

export async function makeUser(role: Role, overrides: Partial<Prisma.UserUncheckedCreateInput> = {}) {
  const n = uid();
  const user = await prisma.user.create({
    data: { fullName: `${role} ${n}`, username: `${role.toLowerCase()}${n}`, email: `${role.toLowerCase()}${n}@test.dev`, passwordHash, role, ...overrides },
  });
  return { user, token: signToken(user) };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
export const api = () => request(app);

/** Standard station: 1 petrol type @1850, tank (cap 1000 / qty 500 / threshold 100), pump 1, supplier; plus one of each role. */
export async function station(opts: { qty?: number; capacity?: number; threshold?: number } = {}) {
  const owner = await makeUser('OWNER');
  const manager = await makeUser('MANAGER');
  const attendant = await makeUser('ATTENDANT');
  const attendant2 = await makeUser('ATTENDANT');
  const petrol = await prisma.fuelType.create({ data: { name: 'Petrol', code: 'PET', currentUnitPrice: D(1850) } });
  const diesel = await prisma.fuelType.create({ data: { name: 'Diesel', code: 'DSL', currentUnitPrice: D(1830) } });
  const tank = await prisma.fuelTank.create({
    data: {
      name: 'Tank A',
      fuelTypeId: petrol.id,
      capacityLitres: D(opts.capacity ?? 1000),
      currentQuantityLitres: D(opts.qty ?? 500),
      lowStockThresholdLitres: D(opts.threshold ?? 100),
    },
  });
  const pump = await prisma.pump.create({ data: { pumpNumber: 1, tankId: tank.id, fuelTypeId: petrol.id } });
  const supplier = await prisma.supplier.create({ data: { name: 'Test Supplier', phone: '0788000000' } });
  return { owner, manager, attendant, attendant2, petrol, diesel, tank, pump, supplier };
}

type Station = Awaited<ReturnType<typeof station>>;

/** Puts the attendant on an ACTIVE shift directly in the DB (fast path for tests that are not about shifts). */
export async function activeShift(s: Station, who: { user: { id: string } } = s.attendant, opening = 1000) {
  return prisma.shift.create({
    data: {
      attendantId: who.user.id,
      assignedByUserId: s.manager.user.id,
      status: 'ACTIVE',
      scheduledStartAt: new Date(Date.now() - 3_600_000),
      scheduledEndAt: new Date(Date.now() + 7 * 3_600_000),
      startedAt: new Date(),
      openingMeterReading: D(opening),
    },
  });
}

export const sell = (token: string, body: Record<string, unknown>) =>
  api().post('/api/sales').set(auth(token)).send({ paymentMethod: 'CASH', ...body });

export const tankQty = async (id: string) => (await prisma.fuelTank.findUniqueOrThrow({ where: { id } })).currentQuantityLitres;
export const notificationsOf = (userId: string, type?: Prisma.NotificationWhereInput['type']) =>
  prisma.notification.findMany({ where: { recipientUserId: userId, ...(type ? { type } : {}) }, orderBy: { createdAt: 'asc' } });
