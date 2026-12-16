import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma';
import { D, lineTotal } from '../../lib/decimal';
import { conflict, notFound, unprocessable } from '../../lib/errors';
import { pageArgs, pageMeta, type Pagination } from '../../lib/pagination';
import { localDateToInstant } from '../../lib/time';
import { incrementStock, syncLowStockState } from '../tanks/inventory.service';
import { notifyRoles } from '../notifications/notifications.service';

const include = {
  supplier: { select: { id: true, name: true } },
  tank: { select: { id: true, name: true } },
  fuelType: { select: { id: true, name: true, code: true } },
  recordedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.FuelDeliveryInclude;

export interface CreateDelivery {
  supplierId: string;
  tankId: string;
  fuelTypeId: string;
  quantityLitres: string;
  unitCost: string;
  invoiceReference: string;
  deliveredAt: Date;
}

export async function createDelivery(userId: string, input: CreateDelivery) {
  if (input.deliveredAt.getTime() > Date.now() + 5 * 60_000) {
    throw unprocessable('Delivery date cannot be in the future', 'INVALID_DATE');
  }
  const quantity = D(input.quantityLitres);
  const totalCost = lineTotal(quantity, input.unitCost);

  try {
    return await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
      if (!supplier || !supplier.isActive) throw unprocessable('Supplier does not exist or is inactive', 'INVALID_SUPPLIER');

      const tank = await tx.fuelTank.findUnique({ where: { id: input.tankId }, include: { fuelType: true } });
      if (!tank || !tank.isActive) throw unprocessable('Destination tank does not exist or is inactive', 'INVALID_TANK');
      if (tank.fuelTypeId !== input.fuelTypeId) {
        throw unprocessable(`${tank.name} stores ${tank.fuelType.name}; the delivery fuel type does not match`, 'FUEL_TYPE_MISMATCH');
      }

      const newQty = await incrementStock(tx, tank.id, quantity);
      if (!newQty) {
        const fresh = await tx.fuelTank.findUniqueOrThrow({ where: { id: tank.id } });
        const room = fresh.capacityLitres.sub(fresh.currentQuantityLitres);
        throw unprocessable(`Delivery exceeds tank capacity: ${tank.name} can only accept ${room.toString()} L more`, 'CAPACITY_EXCEEDED', {
          availableCapacityLitres: room.toString(),
        });
      }

      const delivery = await tx.fuelDelivery.create({
        data: {
          supplierId: supplier.id,
          tankId: tank.id,
          fuelTypeId: tank.fuelTypeId,
          quantityLitres: quantity,
          unitCost: D(input.unitCost),
          totalCost,
          invoiceReference: input.invoiceReference,
          deliveredAt: input.deliveredAt,
          recordedByUserId: userId,
        },
        include,
      });

      await syncLowStockState(tx, tank.id);
      await notifyRoles(tx, ['OWNER', 'MANAGER'], {
        type: 'FUEL_DELIVERY',
        title: 'Fuel delivery received',
        message: `${quantity.toString()} L of ${tank.fuelType.name} from ${supplier.name} added to ${tank.name} (invoice ${input.invoiceReference}).`,
        relatedEntityType: 'DELIVERY',
        relatedEntityId: delivery.id,
      });
      return delivery;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict('This supplier already has a delivery recorded with that invoice reference', 'DUPLICATE_INVOICE');
    }
    throw e;
  }
}

export interface DeliveryQuery extends Pagination {
  search?: string;
  supplierId?: string;
  tankId?: string;
  fuelTypeId?: string;
  from?: string;
  to?: string;
}

export function deliveryWhere(q: Omit<DeliveryQuery, 'page' | 'pageSize'>): Prisma.FuelDeliveryWhereInput {
  return {
    ...(q.supplierId ? { supplierId: q.supplierId } : {}),
    ...(q.tankId ? { tankId: q.tankId } : {}),
    ...(q.fuelTypeId ? { fuelTypeId: q.fuelTypeId } : {}),
    ...(q.from || q.to
      ? { deliveredAt: { ...(q.from ? { gte: localDateToInstant(q.from) } : {}), ...(q.to ? { lt: localDateToInstant(q.to, true) } : {}) } }
      : {}),
    ...(q.search
      ? {
          OR: [
            { invoiceReference: { contains: q.search, mode: 'insensitive' } },
            { supplier: { name: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
}

export async function listDeliveries(q: DeliveryQuery) {
  const where = deliveryWhere(q);
  const [data, total] = await Promise.all([
    prisma.fuelDelivery.findMany({ where, include, orderBy: { deliveredAt: 'desc' }, ...pageArgs(q) }),
    prisma.fuelDelivery.count({ where }),
  ]);
  return { data, meta: pageMeta(q, total) };
}

export async function getDelivery(id: string) {
  const d = await prisma.fuelDelivery.findUnique({ where: { id }, include });
  if (!d) throw notFound('Delivery');
  return d;
}
