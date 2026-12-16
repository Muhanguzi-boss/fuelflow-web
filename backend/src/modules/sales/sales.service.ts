import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PaymentMethod } from '@prisma/client';
import { prisma } from '../../db/prisma';
import { D, lineTotal } from '../../lib/decimal';
import { notFound, unprocessable } from '../../lib/errors';
import { pageArgs, pageMeta, type Pagination } from '../../lib/pagination';
import { localDateToInstant } from '../../lib/time';
import { decrementStock, syncLowStockState } from '../tanks/inventory.service';
import { notifyUsers } from '../notifications/notifications.service';
import type { AuthUser } from '../../middleware/auth';

export const saleInclude = {
  pump: { select: { id: true, pumpNumber: true } },
  fuelType: { select: { id: true, name: true, code: true } },
  shift: { select: { id: true, attendantId: true, attendant: { select: { id: true, fullName: true } } } },
} satisfies Prisma.SaleInclude;

type SaleRow = Prisma.SaleGetPayload<{ include: typeof saleInclude }>;

/** Flat, receipt-friendly representation. */
export function saleDto(s: SaleRow) {
  const { shift, ...rest } = s;
  return { ...rest, shiftId: shift.id, attendant: shift.attendant };
}

const newReference = () => {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `FF-${d}-${randomBytes(3).toString('hex').toUpperCase()}`;
};

export interface CreateSaleInput {
  pumpId: string;
  fuelTypeId?: string;
  quantityLitres: string;
  paymentMethod: PaymentMethod;
  idempotencyKey?: string;
}

/**
 * Records a sale atomically: validate -> price -> deduct stock -> insert sale -> low-stock check -> notify.
 * Any failure rolls the whole transaction back, so stock and notifications are never half-updated.
 */
export async function createSale(user: AuthUser, input: CreateSaleInput) {
  // Namespaced per user so one attendant's key can never collide with / replay another's sale.
  const idemKey = input.idempotencyKey ? `${user.id}:${input.idempotencyKey}` : undefined;
  const quantity = D(input.quantityLitres);

  const result = await prisma.$transaction(async (tx) => {
    if (idemKey) {
      const existing = await tx.sale.findUnique({ where: { idempotencyKey: idemKey }, include: saleInclude });
      if (existing) return { sale: existing, replayed: true };
    }

    const shift = await tx.shift.findFirst({ where: { attendantId: user.id, status: 'ACTIVE' } });
    if (!shift) throw unprocessable('You need an active shift to record sales', 'NO_ACTIVE_SHIFT');
    // Shared row lock: a concurrent "end shift" must wait for this sale to commit (and then sees it in the totals);
    // if the shift was closed first, this returns no row and the sale is rejected.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Shift" WHERE id = ${shift.id}::uuid AND status = 'ACTIVE' FOR SHARE`;
    if (!locked.length) throw unprocessable('Your shift has been closed; sales can no longer be recorded', 'SHIFT_NOT_ACTIVE');

    const pump = await tx.pump.findUnique({ where: { id: input.pumpId }, include: { tank: true, fuelType: true } });
    if (!pump) throw unprocessable('Pump not found', 'INVALID_PUMP');
    if (pump.status !== 'ACTIVE') throw unprocessable(`Pump ${pump.pumpNumber} is out of service`, 'PUMP_OUT_OF_SERVICE');
    if (!pump.tank.isActive) throw unprocessable(`The tank supplying pump ${pump.pumpNumber} is inactive`, 'TANK_INACTIVE');
    if (pump.fuelTypeId !== pump.tank.fuelTypeId) throw unprocessable('Pump and tank fuel types are inconsistent; contact a manager', 'FUEL_TYPE_MISMATCH');
    if (input.fuelTypeId && input.fuelTypeId !== pump.fuelTypeId) {
      throw unprocessable(`Pump ${pump.pumpNumber} dispenses ${pump.fuelType.name}, not the selected fuel type`, 'FUEL_TYPE_MISMATCH');
    }
    if (!pump.fuelType.isActive) throw unprocessable(`${pump.fuelType.name} is deactivated and cannot be sold`, 'FUEL_TYPE_INACTIVE');

    // Authoritative price + total, always computed on the server.
    const unitPrice = pump.fuelType.currentUnitPrice;
    const totalAmount = lineTotal(quantity, unitPrice);

    const remaining = await decrementStock(tx, pump.tankId, quantity);
    if (!remaining) {
      const fresh = await tx.fuelTank.findUniqueOrThrow({ where: { id: pump.tankId } });
      throw unprocessable(`Insufficient fuel: only ${fresh.currentQuantityLitres.toString()} L available in ${fresh.name}`, 'INSUFFICIENT_STOCK', {
        availableLitres: fresh.currentQuantityLitres.toString(),
      });
    }

    const sale = await tx.sale.create({
      data: {
        saleReference: newReference(),
        idempotencyKey: idemKey,
        shiftId: shift.id,
        pumpId: pump.id,
        fuelTypeId: pump.fuelTypeId,
        quantityLitres: quantity,
        unitPriceAtSale: unitPrice,
        totalAmount,
        paymentMethod: input.paymentMethod,
      },
      include: saleInclude,
    });

    await syncLowStockState(tx, pump.tankId);
    await notifyUsers(tx, [user.id], {
      type: 'SALE_RECORDED',
      title: 'Sale recorded',
      message: `${sale.saleReference}: ${quantity.toString()} L of ${pump.fuelType.name} for RWF ${totalAmount.toString()} (${input.paymentMethod.replace('_', ' ').toLowerCase()}).`,
      relatedEntityType: 'SALE',
      relatedEntityId: sale.id,
    });
    return { sale, replayed: false };
  });

  return { sale: saleDto(result.sale), replayed: result.replayed };
}

export interface SalesQuery extends Pagination {
  search?: string;
  from?: string;
  to?: string;
  fuelTypeId?: string;
  pumpId?: string;
  attendantId?: string;
  paymentMethod?: PaymentMethod;
}

/** Attendants are always restricted to their own shifts' sales, regardless of the filters they send. */
export function salesWhere(user: AuthUser, q: Omit<SalesQuery, 'page' | 'pageSize'>): Prisma.SaleWhereInput {
  const attendantId = user.role === 'ATTENDANT' ? user.id : q.attendantId;
  return {
    ...(attendantId ? { shift: { attendantId } } : {}),
    ...(q.fuelTypeId ? { fuelTypeId: q.fuelTypeId } : {}),
    ...(q.pumpId ? { pumpId: q.pumpId } : {}),
    ...(q.paymentMethod ? { paymentMethod: q.paymentMethod } : {}),
    ...(q.from || q.to
      ? { soldAt: { ...(q.from ? { gte: localDateToInstant(q.from) } : {}), ...(q.to ? { lt: localDateToInstant(q.to, true) } : {}) } }
      : {}),
    ...(q.search
      ? {
          OR: [
            { saleReference: { contains: q.search, mode: 'insensitive' } },
            ...(user.role === 'ATTENDANT' ? [] : [{ shift: { attendant: { fullName: { contains: q.search, mode: 'insensitive' as const } } } }]),
          ],
        }
      : {}),
  };
}

export async function listSales(user: AuthUser, q: SalesQuery) {
  const where = salesWhere(user, q);
  const [rows, total, agg] = await Promise.all([
    prisma.sale.findMany({ where, include: saleInclude, orderBy: { soldAt: 'desc' }, ...pageArgs(q) }),
    prisma.sale.count({ where }),
    prisma.sale.aggregate({ where, _sum: { totalAmount: true, quantityLitres: true } }),
  ]);
  return {
    data: rows.map(saleDto),
    meta: { ...pageMeta(q, total), totalAmount: agg._sum.totalAmount ?? D(0), totalLitres: agg._sum.quantityLitres ?? D(0) },
  };
}

export async function getSale(user: AuthUser, id: string) {
  const sale = await prisma.sale.findFirst({
    where: { id, ...(user.role === 'ATTENDANT' ? { shift: { attendantId: user.id } } : {}) },
    include: saleInclude,
  });
  // Another attendant's sale is indistinguishable from a missing one.
  if (!sale) throw notFound('Sale');
  return saleDto(sale);
}
