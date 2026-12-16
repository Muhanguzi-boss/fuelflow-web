import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma';
import { D } from '../../lib/decimal';
import { conflict, notFound, unprocessable } from '../../lib/errors';
import { stockStatus, syncLowStockState } from './inventory.service';

const include = { fuelType: { select: { id: true, name: true, code: true, isActive: true } } } satisfies Prisma.FuelTankInclude;

type TankRow = Prisma.FuelTankGetPayload<{ include: typeof include }>;

export function tankDto(t: TankRow) {
  const { lowStockAlerted: _a, ...rest } = t;
  return {
    ...rest,
    stockStatus: stockStatus(t.currentQuantityLitres, t.lowStockThresholdLitres),
    fillPercent: Number(t.currentQuantityLitres.div(t.capacityLitres).mul(100).toDecimalPlaces(1)),
  };
}

export async function listTanks() {
  const tanks = await prisma.fuelTank.findMany({ include, orderBy: { name: 'asc' } });
  return tanks.map(tankDto);
}

export async function getTank(id: string) {
  const t = await prisma.fuelTank.findUnique({ where: { id }, include });
  if (!t) throw notFound('Tank');
  return tankDto(t);
}

interface CreateTank {
  name: string;
  fuelTypeId: string;
  capacityLitres: string;
  currentQuantityLitres: string;
  lowStockThresholdLitres: string;
}

function assertRanges(capacity: Prisma.Decimal, quantity: Prisma.Decimal, threshold: Prisma.Decimal) {
  if (quantity.gt(capacity)) throw unprocessable('Current quantity cannot exceed the tank capacity', 'EXCEEDS_CAPACITY');
  if (threshold.gt(capacity)) throw unprocessable('Low-stock threshold cannot exceed the tank capacity', 'INVALID_THRESHOLD');
}

export async function createTank(input: CreateTank) {
  assertRanges(D(input.capacityLitres), D(input.currentQuantityLitres), D(input.lowStockThresholdLitres));
  const fuelType = await prisma.fuelType.findUnique({ where: { id: input.fuelTypeId } });
  if (!fuelType || !fuelType.isActive) throw unprocessable('Fuel type does not exist or is inactive', 'INVALID_FUEL_TYPE');
  const id = await prisma.$transaction(async (tx) => {
    const t = await tx.fuelTank.create({ data: input });
    await syncLowStockState(tx, t.id);
    return t.id;
  });
  return getTank(id);
}

interface UpdateTank {
  name?: string;
  capacityLitres?: string;
  lowStockThresholdLitres?: string;
  isActive?: boolean;
}

/** Quantity is deliberately NOT editable here: stock only moves through sales and deliveries. */
export async function updateTank(id: string, input: UpdateTank) {
  await prisma.$transaction(async (tx) => {
    const t = await tx.fuelTank.findUnique({ where: { id } });
    if (!t) throw notFound('Tank');
    const capacity = input.capacityLitres ? D(input.capacityLitres) : t.capacityLitres;
    const threshold = input.lowStockThresholdLitres ? D(input.lowStockThresholdLitres) : t.lowStockThresholdLitres;
    assertRanges(capacity, t.currentQuantityLitres, threshold);
    if (input.isActive === false) {
      const active = await tx.pump.count({ where: { tankId: id, status: 'ACTIVE' } });
      if (active > 0) throw conflict('Set this tank\'s pumps out of service (or move them to another tank) before deactivating it');
    }
    await tx.fuelTank.update({ where: { id }, data: input });
    await syncLowStockState(tx, id);
  });
  return getTank(id);
}

export async function inventory() {
  const tanks = await listTanks();
  const byFuel = new Map<string, { fuelType: string; code: string; quantityLitres: Prisma.Decimal; capacityLitres: Prisma.Decimal; tanks: number }>();
  for (const t of tanks.filter((x) => x.isActive)) {
    const cur = byFuel.get(t.fuelTypeId) ?? { fuelType: t.fuelType.name, code: t.fuelType.code, quantityLitres: D(0), capacityLitres: D(0), tanks: 0 };
    cur.quantityLitres = cur.quantityLitres.add(t.currentQuantityLitres);
    cur.capacityLitres = cur.capacityLitres.add(t.capacityLitres);
    cur.tanks += 1;
    byFuel.set(t.fuelTypeId, cur);
  }
  return { tanks, byFuelType: [...byFuel.values()] };
}

/** Inventory history for a tank: sales (out) and deliveries (in), newest first. */
export async function tankHistory(id: string, limit = 50) {
  const tank = await prisma.fuelTank.findUnique({ where: { id } });
  if (!tank) throw notFound('Tank');
  const [sales, deliveries] = await Promise.all([
    prisma.sale.findMany({
      where: { pump: { tankId: id } },
      orderBy: { soldAt: 'desc' },
      take: limit,
      include: { pump: { select: { pumpNumber: true } } },
    }),
    prisma.fuelDelivery.findMany({
      where: { tankId: id },
      orderBy: { deliveredAt: 'desc' },
      take: limit,
      include: { supplier: { select: { name: true } } },
    }),
  ]);
  const events = [
    ...sales.map((s) => ({
      kind: 'SALE' as const,
      id: s.id,
      at: s.soldAt,
      litresChange: s.quantityLitres.neg(),
      description: `Sale ${s.saleReference} via pump ${s.pump.pumpNumber}`,
    })),
    ...deliveries.map((d) => ({
      kind: 'DELIVERY' as const,
      id: d.id,
      at: d.deliveredAt,
      litresChange: d.quantityLitres,
      description: `Delivery from ${d.supplier.name} (invoice ${d.invoiceReference})`,
    })),
  ];
  return events.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}
