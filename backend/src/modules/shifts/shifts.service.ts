import { Prisma } from '@prisma/client';
import type { ShiftStatus } from '@prisma/client';
import { prisma, type Db } from '../../db/prisma';
import { D, ZERO } from '../../lib/decimal';
import { conflict, notFound, unprocessable } from '../../lib/errors';
import { pageArgs, pageMeta, type Pagination } from '../../lib/pagination';
import { localDateToInstant } from '../../lib/time';
import { notifyRoles, notifyUsers } from '../notifications/notifications.service';
import type { AuthUser } from '../../middleware/auth';

/** The only legal status transitions. Anything else is rejected with 409. */
export const SHIFT_TRANSITIONS: Record<ShiftStatus, ShiftStatus[]> = {
  SCHEDULED: ['ACTIVE', 'CANCELLED'],
  ACTIVE: ['CLOSED'],
  CLOSED: ['RECONCILED'],
  RECONCILED: [],
  CANCELLED: [],
};

const include = {
  attendant: { select: { id: true, fullName: true, username: true } },
  assignedBy: { select: { id: true, fullName: true } },
  reconciliation: { include: { reconciledBy: { select: { id: true, fullName: true } } } },
} satisfies Prisma.ShiftInclude;

type ShiftRow = Prisma.ShiftGetPayload<{ include: typeof include }>;

async function liveTotals(db: Db, shiftIds: string[]) {
  if (!shiftIds.length) return new Map<string, { litres: Prisma.Decimal; amount: Prisma.Decimal; count: number }>();
  const groups = await db.sale.groupBy({
    by: ['shiftId'],
    where: { shiftId: { in: shiftIds } },
    _sum: { quantityLitres: true, totalAmount: true },
    _count: true,
  });
  return new Map(groups.map((g) => [g.shiftId, { litres: g._sum.quantityLitres ?? ZERO, amount: g._sum.totalAmount ?? ZERO, count: g._count }]));
}

/** ACTIVE shifts report live totals from their sales; closed shifts report the frozen values. */
function withTotals(s: ShiftRow, live?: { litres: Prisma.Decimal; amount: Prisma.Decimal; count: number }) {
  const active = s.status === 'ACTIVE' || s.status === 'SCHEDULED';
  const litres = active ? (live?.litres ?? ZERO) : s.totalLitresSold;
  const amount = active ? (live?.amount ?? ZERO) : s.totalSalesAmount;
  const meterLitres = s.openingMeterReading && s.closingMeterReading ? s.closingMeterReading.sub(s.openingMeterReading) : null;
  return {
    ...s,
    totalLitresSold: litres,
    totalSalesAmount: amount,
    salesCount: live?.count ?? 0,
    meterLitres,
    litresDiscrepancy: meterLitres ? meterLitres.sub(litres) : null,
  };
}

const findOwned = async (db: Db, id: string, user: AuthUser) => {
  const s = await db.shift.findFirst({ where: { id, ...(user.role === 'ATTENDANT' ? { attendantId: user.id } : {}) }, include });
  if (!s) throw notFound('Shift');
  return s;
};

// ---------------------------------------------------------------- assignment
export async function createShift(user: AuthUser, input: { attendantId: string; scheduledStartAt: Date; scheduledEndAt: Date }) {
  if (input.scheduledEndAt <= input.scheduledStartAt) throw unprocessable('Shift end must be after its start', 'INVALID_WINDOW');
  if (input.scheduledEndAt.getTime() - input.scheduledStartAt.getTime() > 16 * 3_600_000) {
    throw unprocessable('A shift cannot be longer than 16 hours', 'INVALID_WINDOW');
  }
  return prisma.$transaction(async (tx) => {
    const attendant = await tx.user.findUnique({ where: { id: input.attendantId } });
    if (!attendant || attendant.role !== 'ATTENDANT') throw unprocessable('Selected user is not an attendant', 'INVALID_ATTENDANT');
    if (!attendant.isActive) throw unprocessable('Selected attendant account is deactivated', 'INVALID_ATTENDANT');

    const overlapping = await tx.shift.findFirst({
      where: {
        attendantId: attendant.id,
        status: { in: ['SCHEDULED', 'ACTIVE'] },
        scheduledStartAt: { lt: input.scheduledEndAt },
        scheduledEndAt: { gt: input.scheduledStartAt },
      },
    });
    if (overlapping) throw conflict(`${attendant.fullName} already has a shift that overlaps this time window`, 'SHIFT_OVERLAP');

    const shift = await tx.shift.create({ data: { ...input, assignedByUserId: user.id }, include });
    return withTotals(shift);
  });
}

export async function cancelShift(id: string) {
  return prisma.$transaction(async (tx) => {
    const r = await tx.shift.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
    if (r.count === 0) await explainFailedTransition(tx, id, 'CANCELLED');
    return withTotals(await tx.shift.findUniqueOrThrow({ where: { id }, include }));
  });
}

/** Called when a guarded `updateMany` matched nothing: tell the caller why (missing vs. wrong state). */
async function explainFailedTransition(tx: Db, id: string, target: ShiftStatus): Promise<never> {
  const s = await tx.shift.findUnique({ where: { id } });
  if (!s) throw notFound('Shift');
  throw conflict(`Shift is ${s.status}; it cannot move to ${target}`, 'INVALID_TRANSITION');
}

// ---------------------------------------------------------------- start / end
export async function startShift(user: AuthUser, id: string, openingMeterReading: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const shift = await tx.shift.findFirst({ where: { id, attendantId: user.id } });
      if (!shift) throw notFound('Shift');
      if (shift.status !== 'SCHEDULED') throw conflict(`Shift is ${shift.status}; only a SCHEDULED shift can be started`, 'INVALID_TRANSITION');

      const other = await tx.shift.findFirst({ where: { attendantId: user.id, status: 'ACTIVE' } });
      if (other) throw conflict('You already have an active shift. End it before starting another.', 'SHIFT_ALREADY_ACTIVE');

      // Guarded update: only one of several concurrent/retried requests can win. The partial unique index
      // (one ACTIVE shift per attendant) backs this up at the database level.
      const r = await tx.shift.updateMany({
        where: { id, attendantId: user.id, status: 'SCHEDULED' },
        data: { status: 'ACTIVE', startedAt: new Date(), openingMeterReading: D(openingMeterReading) },
      });
      if (r.count === 0) await explainFailedTransition(tx, id, 'ACTIVE');

      await notifyRoles(tx, ['OWNER', 'MANAGER'], {
        type: 'SHIFT_STARTED',
        title: 'Shift started',
        message: `${user.fullName} started their shift.`,
        relatedEntityType: 'SHIFT',
        relatedEntityId: id,
      });
      return withTotals(await tx.shift.findUniqueOrThrow({ where: { id }, include }));
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict('You already have an active shift. End it before starting another.', 'SHIFT_ALREADY_ACTIVE');
    }
    throw e;
  }
}

export async function endShift(user: AuthUser, id: string, closingMeterReading: string) {
  return prisma.$transaction(async (tx) => {
    const shift = await tx.shift.findFirst({ where: { id, attendantId: user.id } });
    if (!shift) throw notFound('Shift');
    if (shift.status !== 'ACTIVE') throw conflict(`Shift is ${shift.status}; only an ACTIVE shift can be ended`, 'INVALID_TRANSITION');
    const closing = D(closingMeterReading);
    if (shift.openingMeterReading && closing.lt(shift.openingMeterReading)) {
      throw unprocessable(`Closing meter reading cannot be lower than the opening reading (${shift.openingMeterReading.toString()})`, 'INVALID_METER_READING');
    }

    // Closing the row first takes the row lock, so in-flight sales (which hold a shared lock) finish before totals are read.
    const r = await tx.shift.updateMany({
      where: { id, attendantId: user.id, status: 'ACTIVE' },
      data: { status: 'CLOSED', endedAt: new Date(), closingMeterReading: closing },
    });
    if (r.count === 0) await explainFailedTransition(tx, id, 'CLOSED');

    const totals = (await liveTotals(tx, [id])).get(id);
    await tx.shift.update({
      where: { id },
      data: { totalLitresSold: totals?.litres ?? ZERO, totalSalesAmount: totals?.amount ?? ZERO },
    });

    const amount = (totals?.amount ?? ZERO).toString();
    const litres = (totals?.litres ?? ZERO).toString();
    await notifyRoles(tx, ['OWNER', 'MANAGER'], {
      type: 'SHIFT_RECONCILIATION',
      title: 'Shift ready for reconciliation',
      message: `${user.fullName} closed their shift: ${litres} L sold, RWF ${amount} recorded.`,
      relatedEntityType: 'SHIFT',
      relatedEntityId: id,
    });
    await notifyUsers(tx, [user.id], {
      type: 'SHIFT_ENDED',
      title: 'Shift ended',
      message: `Your shift is closed: ${litres} L sold, RWF ${amount} in sales. A manager will reconcile it.`,
      relatedEntityType: 'SHIFT',
      relatedEntityId: id,
    });
    return withTotals(await tx.shift.findUniqueOrThrow({ where: { id }, include }), totals && { ...totals });
  });
}

// ---------------------------------------------------------------- reconciliation
export async function reconcileShift(user: AuthUser, id: string, note?: string) {
  return prisma.$transaction(async (tx) => {
    const shift = await tx.shift.findUnique({ where: { id } });
    if (!shift) throw notFound('Shift');
    if (shift.status === 'RECONCILED') throw conflict('This shift has already been reconciled', 'ALREADY_RECONCILED');
    if (shift.status !== 'CLOSED') throw conflict(`Shift is ${shift.status}; only a CLOSED shift can be reconciled`, 'INVALID_TRANSITION');

    const meterLitres =
      shift.openingMeterReading && shift.closingMeterReading ? shift.closingMeterReading.sub(shift.openingMeterReading) : shift.totalLitresSold;
    const discrepancy = meterLitres.sub(shift.totalLitresSold);
    if (!discrepancy.isZero() && !note) {
      throw unprocessable(
        `Meter readings differ from recorded sales by ${discrepancy.toString()} L. A reconciliation note explaining the difference is required.`,
        'NOTE_REQUIRED',
        { litresDiscrepancy: discrepancy.toString() },
      );
    }

    // Guarded update + unique(shiftId): a repeated or concurrent reconcile request cannot succeed twice.
    const r = await tx.shift.updateMany({ where: { id, status: 'CLOSED' }, data: { status: 'RECONCILED' } });
    if (r.count === 0) throw conflict('This shift has already been reconciled', 'ALREADY_RECONCILED');

    await tx.shiftReconciliation.create({
      data: {
        shiftId: id,
        reconciledByUserId: user.id,
        meterLitres,
        recordedLitres: shift.totalLitresSold,
        litresDiscrepancy: discrepancy,
        recordedAmount: shift.totalSalesAmount,
        reconciliationNote: note || null,
      },
    });

    const attendant = await tx.user.findUniqueOrThrow({ where: { id: shift.attendantId } });
    const message = (who: string) => `${who} shift was reconciled by ${user.fullName}${discrepancy.isZero() ? '' : ` (discrepancy ${discrepancy.toString()} L)`}.`;
    await notifyUsers(tx, [shift.attendantId], {
      type: 'SHIFT_RECONCILIATION',
      title: 'Your shift was reconciled',
      message: message('Your'),
      relatedEntityType: 'SHIFT',
      relatedEntityId: id,
    });
    await notifyRoles(
      tx,
      ['OWNER', 'MANAGER'],
      {
        type: 'SHIFT_RECONCILIATION',
        title: 'Shift reconciled',
        message: message(`${attendant.fullName}'s`),
        relatedEntityType: 'SHIFT',
        relatedEntityId: id,
      },
      [user.id],
    );
    return getShift(user, id, tx);
  });
}

// ---------------------------------------------------------------- queries
export interface ShiftQuery extends Pagination {
  status?: ShiftStatus;
  attendantId?: string;
  from?: string;
  to?: string;
}

export function shiftWhere(user: AuthUser, q: Omit<ShiftQuery, 'page' | 'pageSize'>): Prisma.ShiftWhereInput {
  const attendantId = user.role === 'ATTENDANT' ? user.id : q.attendantId;
  return {
    ...(attendantId ? { attendantId } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.from || q.to
      ? { scheduledStartAt: { ...(q.from ? { gte: localDateToInstant(q.from) } : {}), ...(q.to ? { lt: localDateToInstant(q.to, true) } : {}) } }
      : {}),
  };
}

export async function listShifts(user: AuthUser, q: ShiftQuery) {
  const where = shiftWhere(user, q);
  const [rows, total] = await Promise.all([
    prisma.shift.findMany({ where, include, orderBy: { scheduledStartAt: 'desc' }, ...pageArgs(q) }),
    prisma.shift.count({ where }),
  ]);
  const live = await liveTotals(prisma, rows.map((r) => r.id));
  return { data: rows.map((r) => withTotals(r, live.get(r.id))), meta: pageMeta(q, total) };
}

export async function currentShift(user: AuthUser) {
  const s = await prisma.shift.findFirst({ where: { attendantId: user.id, status: 'ACTIVE' }, include });
  if (!s) return null;
  return withTotals(s, (await liveTotals(prisma, [s.id])).get(s.id));
}

/** Detail view used for shift summaries and reconciliation review. */
export async function getShift(user: AuthUser, id: string, db: Db = prisma) {
  const shift = await findOwned(db, id, user);
  const [live, sales] = await Promise.all([
    liveTotals(db, [id]),
    db.sale.findMany({
      where: { shiftId: id },
      orderBy: { soldAt: 'desc' },
      include: { pump: { select: { pumpNumber: true } }, fuelType: { select: { name: true } } },
    }),
  ]);
  const byFuel = new Map<string, { fuelType: string; litres: Prisma.Decimal; amount: Prisma.Decimal; count: number }>();
  const byPayment = new Map<string, { paymentMethod: string; amount: Prisma.Decimal; count: number }>();
  for (const s of sales) {
    const f = byFuel.get(s.fuelTypeId) ?? { fuelType: s.fuelType.name, litres: ZERO, amount: ZERO, count: 0 };
    byFuel.set(s.fuelTypeId, { ...f, litres: f.litres.add(s.quantityLitres), amount: f.amount.add(s.totalAmount), count: f.count + 1 });
    const p = byPayment.get(s.paymentMethod) ?? { paymentMethod: s.paymentMethod, amount: ZERO, count: 0 };
    byPayment.set(s.paymentMethod, { ...p, amount: p.amount.add(s.totalAmount), count: p.count + 1 });
  }
  return {
    ...withTotals(shift, live.get(id)),
    sales,
    breakdown: { byFuelType: [...byFuel.values()], byPaymentMethod: [...byPayment.values()] },
  };
}
