import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, Droplets, Fuel, ShoppingCart, Users, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../auth/AuthContext';
import { ShiftBadge, StockBadge } from '../components/badges';
import { NotificationIcon } from '../components/NotificationIcon';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { Button, Card, PageHeader, Skeleton, StatCard } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, litres, notificationLink, number, rwf, timeAgo } from '../lib/format';
import type { AppNotification, Delivery, Sale, ShiftStatus, StockStatus } from '../lib/types';

interface ChartDay {
  date: string;
  revenue: string;
  litres: string;
  sales: number;
}
interface Common {
  role: string;
  today: { revenue: string; litres: string; salesCount: number };
  recentSales: Sale[];
  recentNotifications: AppNotification[];
  unreadNotifications: number;
}
interface StaffSummary extends Common {
  inventoryByFuelType: { fuelType: string; code: string; quantityLitres: string; capacityLitres: string; tanks: number }[];
  lowStockTanks: { id: string; name: string; fuelType: { name: string }; currentQuantityLitres: string; lowStockThresholdLitres: string; stockStatus: StockStatus }[];
  pumps: { active: number; outOfService: number };
  activeShifts: { id: string; startedAt: string; attendant: { fullName: string } }[];
  shiftsAwaitingReconciliation: number;
  recentDeliveries: (Omit<Delivery, 'recordedBy' | 'supplier' | 'tank' | 'fuelType'> & { supplier: { name: string }; tank: { name: string }; fuelType: { name: string } })[];
}
interface AttendantSummary extends Common {
  activeShift: { id: string; startedAt: string; litres: string; amount: string; count: number } | null;
  upcomingShifts: { id: string; status: ShiftStatus; scheduledStartAt: string; scheduledEndAt: string }[];
}

function SalesChart() {
  const q = useQuery({ queryKey: ['dashboard', 'chart'], queryFn: () => api.get<{ data: ChartDay[] }>('/dashboard/sales-chart').then((r) => r.data) });
  const data = (q.data ?? []).map((d) => ({
    ...d,
    revenueNum: Number(d.revenue),
    label: new Date(`${d.date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }),
  }));
  const empty = data.every((d) => d.revenueNum === 0);
  return (
    <Card title="Sales, last 7 days (RWF)">
      <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={empty} empty={<EmptyState title="No sales in the last 7 days" message="Revenue will appear here as soon as fuel is sold." />}>
        <div className="h-64" role="img" aria-label="Bar chart of daily sales revenue for the last seven days">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: '#64748b', fontSize: 12 }} />
              <YAxis tickLine={false} axisLine={false} width={56} tick={{ fill: '#64748b', fontSize: 12 }} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
              <Tooltip
                cursor={{ fill: '#f1f5f9' }}
                content={({ active, payload }) => {
                  const d = active && payload?.[0]?.payload;
                  if (!d) return null;
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
                      <p className="font-semibold text-slate-900">{d.label}</p>
                      <p className="text-slate-700">{rwf(d.revenue)}</p>
                      <p className="text-slate-500">
                        {litres(d.litres)} · {d.sales} sale{d.sales === 1 ? '' : 's'}
                      </p>
                    </div>
                  );
                }}
              />
              <Bar dataKey="revenueNum" fill="#c2410c" radius={[4, 4, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </QueryBoundary>
    </Card>
  );
}

function RecentSales({ sales, showAttendant }: { sales: Sale[]; showAttendant: boolean }) {
  return (
    <Card title="Recent sales" padded={false} action={<Link to="/sales" className="text-xs font-medium text-orange-700 hover:underline">View all</Link>}>
      {sales.length === 0 ? (
        <EmptyState title="No sales yet" />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Reference</Th>
              <Th>Time</Th>
              <Th>Fuel</Th>
              {showAttendant && <Th>Attendant</Th>}
              <Th right>Litres</Th>
              <Th right>Total</Th>
            </tr>
          </thead>
          <tbody>
            {sales.map((s) => (
              <tr key={s.id}>
                <Td>
                  <Link className="font-medium text-orange-700 hover:underline" to={`/sales/${s.id}`}>
                    {s.saleReference}
                  </Link>
                </Td>
                <Td>{dateTime(s.soldAt)}</Td>
                <Td>
                  {s.fuelType.name} · P{s.pump.pumpNumber}
                </Td>
                {showAttendant && <Td>{s.attendant.fullName}</Td>}
                <Td right>{number(s.quantityLitres)}</Td>
                <Td right>{rwf(s.totalAmount)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

function RecentNotifications({ items }: { items: AppNotification[] }) {
  return (
    <Card title="Recent notifications" action={<Link to="/notifications" className="text-xs font-medium text-orange-700 hover:underline">View all</Link>}>
      {items.length === 0 ? (
        <EmptyState title="No notifications yet" />
      ) : (
        <ul className="space-y-3">
          {items.map((n) => {
            const link = notificationLink(n.relatedEntityType, n.relatedEntityId);
            const body = (
              <div className="flex gap-3">
                <NotificationIcon type={n.type} />
                <div className="min-w-0">
                  <p className={`text-sm ${n.isRead ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</p>
                  <p className="line-clamp-2 text-xs text-slate-500">{n.message}</p>
                  <p className="text-[11px] text-slate-400">{timeAgo(n.createdAt)}</p>
                </div>
              </div>
            );
            return <li key={n.id}>{link ? <Link to={link} className="block rounded-lg hover:bg-slate-50">{body}</Link> : body}</li>;
          })}
        </ul>
      )}
    </Card>
  );
}

function StaffDashboard({ d }: { d: StaffSummary }) {
  const totalPumps = d.pumps.active + d.pumps.outOfService;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Revenue today" value={rwf(d.today.revenue)} hint={`${d.today.salesCount} sale${d.today.salesCount === 1 ? '' : 's'}`} icon={<Wallet className="size-5" />} tone="orange" />
        <StatCard label="Litres sold today" value={litres(d.today.litres)} icon={<Droplets className="size-5" />} tone="blue" />
        <StatCard label="Active pumps" value={`${d.pumps.active} / ${totalPumps}`} hint={d.pumps.outOfService ? `${d.pumps.outOfService} out of service` : 'All in service'} icon={<Fuel className="size-5" />} tone="green" />
        <StatCard label="Active shifts" value={d.activeShifts.length} hint={d.shiftsAwaitingReconciliation ? `${d.shiftsAwaitingReconciliation} awaiting reconciliation` : 'Nothing to reconcile'} icon={<Users className="size-5" />} />
        <StatCard label="Low-stock tanks" value={d.lowStockTanks.length} hint={d.lowStockTanks.length ? 'Needs attention' : 'All tanks healthy'} icon={<AlertTriangle className="size-5" />} tone={d.lowStockTanks.length ? 'red' : 'green'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <SalesChart />
        </div>
        <Card title="Inventory by fuel type">
          {d.inventoryByFuelType.length === 0 ? (
            <EmptyState title="No tanks registered" message="Add tanks on the Inventory page." />
          ) : (
            <ul className="space-y-4">
              {d.inventoryByFuelType.map((f) => {
                const pct = Math.min(100, (Number(f.quantityLitres) / Number(f.capacityLitres)) * 100);
                return (
                  <li key={f.code}>
                    <div className="flex justify-between text-sm">
                      <span className="font-medium text-slate-800">{f.fuelType}</span>
                      <span className="text-slate-500">
                        {litres(f.quantityLitres)} / {litres(f.capacityLitres)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 rounded-full bg-slate-100" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`${f.fuelType} stock`}>
                      <div className="h-2 rounded-full bg-orange-700" style={{ width: `${pct}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {d.lowStockTanks.length > 0 && (
        <Card title="Low-stock tanks" padded={false}>
          <Table>
            <thead>
              <tr>
                <Th>Tank</Th>
                <Th>Fuel</Th>
                <Th right>Current</Th>
                <Th right>Threshold</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {d.lowStockTanks.map((t) => (
                <tr key={t.id}>
                  <Td>{t.name}</Td>
                  <Td>{t.fuelType.name}</Td>
                  <Td right>{litres(t.currentQuantityLitres)}</Td>
                  <Td right>{litres(t.lowStockThresholdLitres)}</Td>
                  <Td>
                    <StockBadge status={t.stockStatus} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          <RecentSales sales={d.recentSales} showAttendant />
          <Card title="Recent deliveries" padded={false} action={<Link to="/deliveries" className="text-xs font-medium text-orange-700 hover:underline">View all</Link>}>
            {d.recentDeliveries.length === 0 ? (
              <EmptyState title="No deliveries recorded" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Date</Th>
                    <Th>Supplier</Th>
                    <Th>Tank</Th>
                    <Th right>Litres</Th>
                    <Th right>Cost</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.recentDeliveries.map((x) => (
                    <tr key={x.id}>
                      <Td>{dateTime(x.deliveredAt)}</Td>
                      <Td>{x.supplier.name}</Td>
                      <Td>
                        {x.tank.name} ({x.fuelType.name})
                      </Td>
                      <Td right>{number(x.quantityLitres)}</Td>
                      <Td right>{rwf(x.totalCost)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
        <div className="min-w-0 space-y-6">
          <Card title="Active shifts">
            {d.activeShifts.length === 0 ? (
              <p className="text-sm text-slate-500">Nobody is on shift right now.</p>
            ) : (
              <ul className="space-y-2">
                {d.activeShifts.map((s) => (
                  <li key={s.id}>
                    <Link to={`/shifts/${s.id}`} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                      <span className="font-medium">{s.attendant.fullName}</span>
                      <span className="text-xs text-slate-500">since {dateTime(s.startedAt)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <RecentNotifications items={d.recentNotifications} />
        </div>
      </div>
    </div>
  );
}

function AttendantDashboard({ d }: { d: AttendantSummary }) {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="My sales today" value={rwf(d.today.revenue)} hint={`${d.today.salesCount} sale${d.today.salesCount === 1 ? '' : 's'}`} icon={<Wallet className="size-5" />} tone="orange" />
        <StatCard label="My litres today" value={litres(d.today.litres)} icon={<Droplets className="size-5" />} tone="blue" />
        <StatCard
          label="Current shift"
          value={d.activeShift ? 'On shift' : 'Off shift'}
          hint={d.activeShift ? `Started ${dateTime(d.activeShift.startedAt)}` : 'No active shift'}
          icon={<CalendarClock className="size-5" />}
          tone={d.activeShift ? 'green' : 'slate'}
        />
      </div>

      <Card title="My shift">
        {d.activeShift ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm text-slate-500">This shift so far</p>
              <p className="text-lg font-semibold">
                {rwf(d.activeShift.amount)} · {litres(d.activeShift.litres)} · {d.activeShift.count} sale{d.activeShift.count === 1 ? '' : 's'}
              </p>
            </div>
            <div className="flex gap-2">
              <Link to="/sales/new">
                <Button>
                  <ShoppingCart className="size-4" /> Record a sale
                </Button>
              </Link>
              <Link to={`/shifts/${d.activeShift.id}`}>
                <Button variant="secondary">Shift summary</Button>
              </Link>
            </div>
          </div>
        ) : d.upcomingShifts.length ? (
          <ul className="space-y-2">
            {d.upcomingShifts.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-sm">
                <span>
                  {dateTime(s.scheduledStartAt)} → {dateTime(s.scheduledEndAt)} <ShiftBadge status={s.status} />
                </span>
                <Link to="/shifts">
                  <Button size="sm">Go to my shifts</Button>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No shift assigned" message="A manager will assign you a shift. You'll be notified when it's ready." />
        )}
      </Card>

      <SalesChart />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <RecentSales sales={d.recentSales} showAttendant={false} />
        </div>
        <RecentNotifications items={d.recentNotifications} />
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['dashboard', 'summary'], queryFn: () => api.get<{ data: StaffSummary | AttendantSummary }>('/dashboard/summary').then((r) => r.data), refetchInterval: 60_000 });
  return (
    <>
      <PageHeader title={`Welcome, ${user?.fullName.split(' ')[0]}`} subtitle={new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} />
      {q.isLoading ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : q.error ? (
        <Card>
          <QueryBoundary isLoading={false} error={q.error} onRetry={() => q.refetch()}>
            {null}
          </QueryBoundary>
        </Card>
      ) : q.data!.role === 'ATTENDANT' ? (
        <AttendantDashboard d={q.data as AttendantSummary} />
      ) : (
        <StaffDashboard d={q.data as StaffSummary} />
      )}
    </>
  );
}

