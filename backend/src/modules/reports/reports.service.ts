import type { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma';
import { ZERO } from '../../lib/decimal';
import { toCsv } from '../../lib/csv';
import { pageArgs, pageMeta } from '../../lib/pagination';
import type { AuthUser } from '../../middleware/auth';
import { deliveryWhere, type DeliveryQuery } from '../deliveries/deliveries.service';
import { saleDto, saleInclude, salesWhere, type SalesQuery } from '../sales/sales.service';
import { listShifts, shiftWhere, type ShiftQuery } from '../shifts/shifts.service';
import { inventory } from '../tanks/tanks.service';

// Reports are manager/owner only (route-level), so salesWhere is never narrowed to a single attendant here.

export async function salesReport(user: AuthUser, q: SalesQuery) {
  const where = salesWhere(user, q);
  const [rows, total, agg] = await Promise.all([
    prisma.sale.findMany({ where, include: saleInclude, orderBy: { soldAt: 'desc' }, ...pageArgs(q) }),
    prisma.sale.count({ where }),
    prisma.sale.aggregate({ where, _sum: { totalAmount: true, quantityLitres: true } }),
  ]);
  return {
    data: rows.map(saleDto),
    meta: pageMeta(q, total),
    totals: { salesCount: total, litres: agg._sum.quantityLitres ?? ZERO, revenue: agg._sum.totalAmount ?? ZERO },
  };
}

export async function salesSummary(user: AuthUser, q: Omit<SalesQuery, 'page' | 'pageSize'>) {
  const where = salesWhere(user, q);
  const [fuelGroups, shiftGroups, paymentGroups, fuelTypes] = await Promise.all([
    prisma.sale.groupBy({ by: ['fuelTypeId'], where, _sum: { totalAmount: true, quantityLitres: true }, _count: true }),
    prisma.sale.groupBy({ by: ['shiftId'], where, _sum: { totalAmount: true, quantityLitres: true }, _count: true }),
    prisma.sale.groupBy({ by: ['paymentMethod'], where, _sum: { totalAmount: true }, _count: true }),
    prisma.fuelType.findMany({ select: { id: true, name: true } }),
  ]);
  const shifts = await prisma.shift.findMany({
    where: { id: { in: shiftGroups.map((g) => g.shiftId) } },
    select: { id: true, attendant: { select: { id: true, fullName: true } } },
  });
  const shiftOwner = new Map(shifts.map((s) => [s.id, s.attendant]));
  const byAttendant = new Map<string, { attendantId: string; attendant: string; salesCount: number; litres: Prisma.Decimal; revenue: Prisma.Decimal }>();
  for (const g of shiftGroups) {
    const a = shiftOwner.get(g.shiftId)!;
    const cur = byAttendant.get(a.id) ?? { attendantId: a.id, attendant: a.fullName, salesCount: 0, litres: ZERO, revenue: ZERO };
    byAttendant.set(a.id, {
      ...cur,
      salesCount: cur.salesCount + g._count,
      litres: cur.litres.add(g._sum.quantityLitres ?? ZERO),
      revenue: cur.revenue.add(g._sum.totalAmount ?? ZERO),
    });
  }
  const fuelName = new Map(fuelTypes.map((f) => [f.id, f.name]));
  return {
    byFuelType: fuelGroups.map((g) => ({
      fuelTypeId: g.fuelTypeId,
      fuelType: fuelName.get(g.fuelTypeId) ?? 'Unknown',
      salesCount: g._count,
      litres: g._sum.quantityLitres ?? ZERO,
      revenue: g._sum.totalAmount ?? ZERO,
    })),
    byAttendant: [...byAttendant.values()].sort((a, b) => b.revenue.comparedTo(a.revenue)),
    byPaymentMethod: paymentGroups.map((g) => ({ paymentMethod: g.paymentMethod, salesCount: g._count, revenue: g._sum.totalAmount ?? ZERO })),
  };
}

const EXPORT_LIMIT = 50_000;

export async function salesCsv(user: AuthUser, q: Omit<SalesQuery, 'page' | 'pageSize'>) {
  const rows = await prisma.sale.findMany({ where: salesWhere(user, q), include: saleInclude, orderBy: { soldAt: 'desc' }, take: EXPORT_LIMIT });
  return toCsv(
    ['Reference', 'Date (UTC)', 'Attendant', 'Pump', 'Fuel', 'Litres', 'Unit price (RWF)', 'Total (RWF)', 'Payment method'],
    rows.map((s) => [
      s.saleReference,
      s.soldAt.toISOString(),
      s.shift.attendant.fullName,
      s.pump.pumpNumber,
      s.fuelType.name,
      s.quantityLitres.toString(),
      s.unitPriceAtSale.toString(),
      s.totalAmount.toString(),
      s.paymentMethod,
    ]),
  );
}

export const inventoryReport = () => inventory();

export async function deliveriesReport(q: DeliveryQuery) {
  const where = deliveryWhere(q);
  const [rows, total, agg, bySupplier, suppliers] = await Promise.all([
    prisma.fuelDelivery.findMany({
      where,
      orderBy: { deliveredAt: 'desc' },
      ...pageArgs(q),
      include: { supplier: { select: { name: true } }, tank: { select: { name: true } }, fuelType: { select: { name: true } }, recordedBy: { select: { fullName: true } } },
    }),
    prisma.fuelDelivery.count({ where }),
    prisma.fuelDelivery.aggregate({ where, _sum: { quantityLitres: true, totalCost: true } }),
    prisma.fuelDelivery.groupBy({ by: ['supplierId'], where, _sum: { quantityLitres: true, totalCost: true }, _count: true }),
    prisma.supplier.findMany({ select: { id: true, name: true } }),
  ]);
  const name = new Map(suppliers.map((s) => [s.id, s.name]));
  return {
    data: rows,
    meta: pageMeta(q, total),
    totals: { deliveries: total, litres: agg._sum.quantityLitres ?? ZERO, cost: agg._sum.totalCost ?? ZERO },
    bySupplier: bySupplier.map((g) => ({
      supplierId: g.supplierId,
      supplier: name.get(g.supplierId) ?? 'Unknown',
      deliveries: g._count,
      litres: g._sum.quantityLitres ?? ZERO,
      cost: g._sum.totalCost ?? ZERO,
    })),
  };
}

export async function shiftsReport(user: AuthUser, q: ShiftQuery) {
  const closedWhere: Prisma.ShiftWhereInput = { AND: [shiftWhere(user, q), { status: { in: ['CLOSED', 'RECONCILED'] } }] };
  const [list, agg] = await Promise.all([
    listShifts(user, q),
    prisma.shift.aggregate({ where: closedWhere, _sum: { totalLitresSold: true, totalSalesAmount: true }, _count: true }),
  ]);
  return {
    ...list,
    // Totals cover closed and reconciled shifts only (active shifts have no frozen totals yet).
    totals: { closedShifts: agg._count, litres: agg._sum.totalLitresSold ?? ZERO, revenue: agg._sum.totalSalesAmount ?? ZERO },
  };
}
