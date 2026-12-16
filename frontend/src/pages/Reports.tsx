import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ShiftBadge, StockBadge } from '../components/badges';
import { DateRange } from '../components/DateRange';
import { Pagination } from '../components/Pagination';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { useToast } from '../components/Toast';
import { Button, Card, cn, PageHeader } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { dateTime, litres, number, paymentLabel, rwf } from '../lib/format';
import type { Delivery, Paged, PaymentMethod, Sale, Shift, Tank } from '../lib/types';

type Tab = 'sales' | 'inventory' | 'deliveries' | 'shifts';
const tabs: { id: Tab; label: string }[] = [
  { id: 'sales', label: 'Sales' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'deliveries', label: 'Deliveries' },
  { id: 'shifts', label: 'Shifts' },
];

const isoDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

function Totals({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="grid gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-3">
      {items.map(([k, v]) => (
        <div key={k} className="bg-white px-5 py-4">
          <p className="text-xs uppercase tracking-wide text-slate-500">{k}</p>
          <p className="mt-1 text-xl font-semibold">{v}</p>
        </div>
      ))}
    </div>
  );
}

interface SalesSummary {
  byFuelType: { fuelTypeId: string; fuelType: string; salesCount: number; litres: string; revenue: string }[];
  byAttendant: { attendantId: string; attendant: string; salesCount: number; litres: string; revenue: string }[];
  byPaymentMethod: { paymentMethod: PaymentMethod; salesCount: number; revenue: string }[];
}

function SalesReport({ params }: { params: Record<string, string> }) {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['reports', 'sales', params, page],
    queryFn: () => api.get<Paged<Sale> & { totals: { salesCount: number; litres: string; revenue: string } }>('/reports/sales', { ...params, page, pageSize: 15 }),
    placeholderData: keepPreviousData,
  });
  const summary = useQuery({ queryKey: ['reports', 'sales-summary', params], queryFn: () => api.get<{ data: SalesSummary }>('/reports/sales/summary', params).then((r) => r.data) });

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button
          variant="secondary"
          onClick={async () => {
            try {
              await api.download('/reports/sales/export', params);
            } catch (e) {
              toast.error(errorMessage(e));
            }
          }}
        >
          <Download className="size-4" /> Export sales CSV
        </Button>
      </div>
      <QueryBoundary isLoading={list.isLoading} error={list.error} onRetry={() => list.refetch()}>
        {list.data && (
          <>
            <Totals items={[['Sales', list.data.totals.salesCount], ['Litres sold', litres(list.data.totals.litres)], ['Revenue', rwf(list.data.totals.revenue)]]} />
            <div className="grid gap-6 lg:grid-cols-2">
              <Card title="By fuel type" padded={false}>
                <QueryBoundary isLoading={summary.isLoading} error={summary.error} isEmpty={summary.data?.byFuelType.length === 0} empty={<EmptyState title="No sales in this period" />}>
                  <Table className="min-w-0">
                    <thead>
                      <tr>
                        <Th>Fuel</Th>
                        <Th right>Sales</Th>
                        <Th right>Litres</Th>
                        <Th right>Revenue</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.data?.byFuelType.map((r) => (
                        <tr key={r.fuelTypeId}>
                          <Td>{r.fuelType}</Td>
                          <Td right>{r.salesCount}</Td>
                          <Td right>{number(r.litres)}</Td>
                          <Td right>{rwf(r.revenue)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </QueryBoundary>
              </Card>
              <Card title="By attendant" padded={false}>
                <QueryBoundary isLoading={summary.isLoading} error={summary.error} isEmpty={summary.data?.byAttendant.length === 0} empty={<EmptyState title="No sales in this period" />}>
                  <Table className="min-w-0">
                    <thead>
                      <tr>
                        <Th>Attendant</Th>
                        <Th right>Sales</Th>
                        <Th right>Litres</Th>
                        <Th right>Revenue</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.data?.byAttendant.map((r) => (
                        <tr key={r.attendantId}>
                          <Td>{r.attendant}</Td>
                          <Td right>{r.salesCount}</Td>
                          <Td right>{number(r.litres)}</Td>
                          <Td right>{rwf(r.revenue)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </QueryBoundary>
              </Card>
            </div>
            <Card title="By payment method" padded={false}>
              <QueryBoundary isLoading={summary.isLoading} error={summary.error} isEmpty={summary.data?.byPaymentMethod.length === 0} empty={<EmptyState title="No sales in this period" />}>
                <Table className="min-w-0">
                  <thead>
                    <tr>
                      <Th>Method</Th>
                      <Th right>Sales</Th>
                      <Th right>Revenue</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.data?.byPaymentMethod.map((r) => (
                      <tr key={r.paymentMethod}>
                        <Td>{paymentLabel[r.paymentMethod]}</Td>
                        <Td right>{r.salesCount}</Td>
                        <Td right>{rwf(r.revenue)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </QueryBoundary>
            </Card>
            <Card title="Sales detail" padded={false}>
              {list.data.data.length === 0 ? (
                <EmptyState title="No sales in this period" />
              ) : (
                <>
                  <Table>
                    <thead>
                      <tr>
                        <Th>Reference</Th>
                        <Th>Date</Th>
                        <Th>Attendant</Th>
                        <Th>Fuel / pump</Th>
                        <Th right>Litres</Th>
                        <Th right>Total</Th>
                        <Th>Payment</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.data.data.map((s) => (
                        <tr key={s.id}>
                          <Td>
                            <Link to={`/sales/${s.id}`} className="font-medium text-orange-700 hover:underline">
                              {s.saleReference}
                            </Link>
                          </Td>
                          <Td>{dateTime(s.soldAt)}</Td>
                          <Td>{s.attendant.fullName}</Td>
                          <Td>
                            {s.fuelType.name} · P{s.pump.pumpNumber}
                          </Td>
                          <Td right>{number(s.quantityLitres)}</Td>
                          <Td right>{rwf(s.totalAmount)}</Td>
                          <Td>{paymentLabel[s.paymentMethod]}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                  <Pagination meta={list.data.meta} onPage={setPage} />
                </>
              )}
            </Card>
          </>
        )}
      </QueryBoundary>
    </div>
  );
}

function InventoryReport() {
  const q = useQuery({ queryKey: ['reports', 'inventory'], queryFn: () => api.get<{ data: { tanks: Tank[]; byFuelType: { fuelType: string; quantityLitres: string; capacityLitres: string; tanks: number }[] } }>('/reports/inventory').then((r) => r.data) });
  return (
    <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={q.data?.tanks.length === 0} empty={<EmptyState title="No tanks registered" />}>
      <div className="space-y-6">
        <Card title="Stock by fuel type" padded={false}>
          <Table className="min-w-0">
            <thead>
              <tr>
                <Th>Fuel</Th>
                <Th right>Tanks</Th>
                <Th right>In stock</Th>
                <Th right>Capacity</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.byFuelType.map((f) => (
                <tr key={f.fuelType}>
                  <Td>{f.fuelType}</Td>
                  <Td right>{f.tanks}</Td>
                  <Td right>{litres(f.quantityLitres)}</Td>
                  <Td right>{litres(f.capacityLitres)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card title="Tanks" padded={false}>
          <Table>
            <thead>
              <tr>
                <Th>Tank</Th>
                <Th>Fuel</Th>
                <Th right>Quantity</Th>
                <Th right>Capacity</Th>
                <Th right>Fill</Th>
                <Th right>Alert at</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.tanks.map((t) => (
                <tr key={t.id}>
                  <Td>{t.name}</Td>
                  <Td>{t.fuelType.name}</Td>
                  <Td right>{litres(t.currentQuantityLitres)}</Td>
                  <Td right>{litres(t.capacityLitres)}</Td>
                  <Td right>{t.fillPercent}%</Td>
                  <Td right>{litres(t.lowStockThresholdLitres)}</Td>
                  <Td>
                    <StockBadge status={t.stockStatus} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>
    </QueryBoundary>
  );
}

function DeliveriesReport({ params }: { params: Record<string, string> }) {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['reports', 'deliveries', params, page],
    queryFn: () =>
      api.get<Paged<Delivery> & { totals: { deliveries: number; litres: string; cost: string }; bySupplier: { supplierId: string; supplier: string; deliveries: number; litres: string; cost: string }[] }>('/reports/deliveries', { ...params, page, pageSize: 15 }),
    placeholderData: keepPreviousData,
  });
  return (
    <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
      {q.data && (
        <div className="space-y-6">
          <Totals items={[['Deliveries', q.data.totals.deliveries], ['Litres received', litres(q.data.totals.litres)], ['Total cost', rwf(q.data.totals.cost)]]} />
          <Card title="By supplier" padded={false}>
            {q.data.bySupplier.length === 0 ? (
              <EmptyState title="No deliveries in this period" />
            ) : (
              <Table className="min-w-0">
                <thead>
                  <tr>
                    <Th>Supplier</Th>
                    <Th right>Deliveries</Th>
                    <Th right>Litres</Th>
                    <Th right>Cost</Th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.bySupplier.map((s) => (
                    <tr key={s.supplierId}>
                      <Td>{s.supplier}</Td>
                      <Td right>{s.deliveries}</Td>
                      <Td right>{number(s.litres)}</Td>
                      <Td right>{rwf(s.cost)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <Card title="Delivery history" padded={false}>
            {q.data.data.length === 0 ? (
              <EmptyState title="No deliveries in this period" />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Date</Th>
                      <Th>Supplier</Th>
                      <Th>Tank / fuel</Th>
                      <Th>Invoice</Th>
                      <Th right>Litres</Th>
                      <Th right>Total cost</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.data.map((d) => (
                      <tr key={d.id}>
                        <Td>{dateTime(d.deliveredAt)}</Td>
                        <Td>{d.supplier.name}</Td>
                        <Td>
                          {d.tank.name} · {d.fuelType.name}
                        </Td>
                        <Td>{d.invoiceReference}</Td>
                        <Td right>{number(d.quantityLitres)}</Td>
                        <Td right>{rwf(d.totalCost)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination meta={q.data.meta} onPage={setPage} />
              </>
            )}
          </Card>
        </div>
      )}
    </QueryBoundary>
  );
}

function ShiftsReport({ params }: { params: Record<string, string> }) {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['reports', 'shifts', params, page],
    queryFn: () => api.get<Paged<Shift> & { totals: { closedShifts: number; litres: string; revenue: string } }>('/reports/shifts', { ...params, page, pageSize: 15 }),
    placeholderData: keepPreviousData,
  });
  return (
    <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
      {q.data && (
        <div className="space-y-6">
          <Totals items={[['Closed / reconciled shifts', q.data.totals.closedShifts], ['Litres sold', litres(q.data.totals.litres)], ['Revenue', rwf(q.data.totals.revenue)]]} />
          <Card title="Shift summary" padded={false}>
            {q.data.data.length === 0 ? (
              <EmptyState title="No shifts in this period" />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Attendant</Th>
                      <Th>Scheduled</Th>
                      <Th>Status</Th>
                      <Th right>Litres</Th>
                      <Th right>Revenue</Th>
                      <Th right>Meter diff</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.data.map((s) => (
                      <tr key={s.id}>
                        <Td>
                          <Link to={`/shifts/${s.id}`} className="font-medium text-orange-700 hover:underline">
                            {s.attendant.fullName}
                          </Link>
                        </Td>
                        <Td>{dateTime(s.scheduledStartAt)}</Td>
                        <Td>
                          <ShiftBadge status={s.status} />
                        </Td>
                        <Td right>{number(s.totalLitresSold)}</Td>
                        <Td right>{rwf(s.totalSalesAmount)}</Td>
                        <Td right className={cn(s.litresDiscrepancy && Number(s.litresDiscrepancy) !== 0 && 'font-semibold text-amber-700')}>
                          {s.litresDiscrepancy === null ? '—' : `${number(s.litresDiscrepancy)} L`}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination meta={q.data.meta} onPage={setPage} />
              </>
            )}
          </Card>
        </div>
      )}
    </QueryBoundary>
  );
}

export default function Reports() {
  const [tab, setTab] = useState<Tab>('sales');
  const [from, setFrom] = useState(isoDay(new Date(Date.now() - 29 * 86_400_000)));
  const [to, setTo] = useState(isoDay(new Date()));
  const params = { from, to };
  return (
    <>
      <PageHeader title="Reports" subtitle="Operational reports calculated from recorded sales, deliveries and shifts." />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={cn('rounded-md px-4 py-1.5 text-sm font-medium', tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100')}>
              {t.label}
            </button>
          ))}
        </div>
        {tab !== 'inventory' && <DateRange label="Report period" from={from} to={to} onChange={(d) => { setFrom(d.from); setTo(d.to); }} />}
      </div>
      {tab === 'sales' && <SalesReport key={`${from}${to}`} params={params} />}
      {tab === 'inventory' && <InventoryReport />}
      {tab === 'deliveries' && <DeliveriesReport key={`${from}${to}`} params={params} />}
      {tab === 'shifts' && <ShiftsReport key={`${from}${to}`} params={params} />}
    </>
  );
}
