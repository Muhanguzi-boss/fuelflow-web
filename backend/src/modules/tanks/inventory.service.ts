import { Prisma } from '@prisma/client';
import type { Db } from '../../db/prisma';
import { D } from '../../lib/decimal';
import { notifyRoles } from '../notifications/notifications.service';

export type StockStatus = 'NORMAL' | 'LOW_STOCK' | 'EMPTY';

/** EMPTY at zero; LOW_STOCK when positive and <= threshold; otherwise NORMAL. */
export function stockStatus(quantity: Prisma.Decimal.Value, threshold: Prisma.Decimal.Value): StockStatus {
  const q = D(quantity);
  if (q.lte(0)) return 'EMPTY';
  return q.lte(D(threshold)) ? 'LOW_STOCK' : 'NORMAL';
}

/**
 * Atomically removes stock. The WHERE clause makes overselling impossible even under concurrency:
 * two simultaneous sales serialise on the row lock and the second re-evaluates against the new quantity.
 * Returns the new quantity, or null when stock is insufficient / tank inactive.
 */
export async function decrementStock(tx: Db, tankId: string, litres: Prisma.Decimal): Promise<Prisma.Decimal | null> {
  const rows = await tx.$queryRaw<{ currentQuantityLitres: Prisma.Decimal }[]>`
    UPDATE "FuelTank"
       SET "currentQuantityLitres" = "currentQuantityLitres" - ${litres.toString()}::numeric, "updatedAt" = now()
     WHERE id = ${tankId}::uuid AND "isActive" = true AND "currentQuantityLitres" >= ${litres.toString()}::numeric
 RETURNING "currentQuantityLitres"`;
  return rows[0] ? D(rows[0].currentQuantityLitres) : null;
}

/** Atomically adds stock; returns null when the tank would exceed its capacity (or is inactive). */
export async function incrementStock(tx: Db, tankId: string, litres: Prisma.Decimal): Promise<Prisma.Decimal | null> {
  const rows = await tx.$queryRaw<{ currentQuantityLitres: Prisma.Decimal }[]>`
    UPDATE "FuelTank"
       SET "currentQuantityLitres" = "currentQuantityLitres" + ${litres.toString()}::numeric, "updatedAt" = now()
     WHERE id = ${tankId}::uuid AND "isActive" = true
       AND "currentQuantityLitres" + ${litres.toString()}::numeric <= "capacityLitres"
 RETURNING "currentQuantityLitres"`;
  return rows[0] ? D(rows[0].currentQuantityLitres) : null;
}

/**
 * Low-stock de-duplication: tank.lowStockAlerted marks "this low-stock episode was already notified".
 *  - qty <= threshold and flag is false -> flip flag to true (conditional UPDATE, so only one caller wins) and notify.
 *  - qty >  threshold and flag is true  -> reset flag so a later drop notifies again.
 * Call inside the same transaction as any quantity / threshold change.
 */
export async function syncLowStockState(tx: Db, tankId: string): Promise<void> {
  const tank = await tx.fuelTank.findUniqueOrThrow({ where: { id: tankId }, include: { fuelType: true } });
  const isLow = tank.currentQuantityLitres.lte(tank.lowStockThresholdLitres);
  if (isLow) {
    const flipped = await tx.fuelTank.updateMany({ where: { id: tankId, lowStockAlerted: false }, data: { lowStockAlerted: true } });
    if (flipped.count === 1) {
      const empty = tank.currentQuantityLitres.lte(0);
      await notifyRoles(tx, ['OWNER', 'MANAGER'], {
        type: 'LOW_STOCK',
        title: empty ? `${tank.name} is empty` : `Low stock: ${tank.name}`,
        message: `${tank.name} (${tank.fuelType.name}) has ${tank.currentQuantityLitres.toString()} L left; the alert threshold is ${tank.lowStockThresholdLitres.toString()} L.`,
        relatedEntityType: 'TANK',
        relatedEntityId: tank.id,
      });
    }
  } else if (tank.lowStockAlerted) {
    await tx.fuelTank.updateMany({ where: { id: tankId, lowStockAlerted: true }, data: { lowStockAlerted: false } });
  }
}
