import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Search } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { DateRange } from '../components/DateRange';
import { inputCls } from '../components/forms';
import { Pagination } from '../components/Pagination';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { useToast } from '../components/Toast';
import { Badge, Button, Card, PageHeader } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import { dateTime, litres, number, paymentLabel, rwf } from '../lib/format';
import type { FuelType, Paged, PaymentMethod, Sale, StaffLite } from '../lib/types';

export default function SalesHistory() {
  const { user, hasRole } = useAuth();
  const toast = useToast();
  const isMgr = hasRole('OWNER', 'MANAGER');
  const [search, setSearch] = useState('');
  const [f, setF] = useState({ from: '', to: '', paymentMethod: '', fuelTypeId: '', attendantId: '' });
  const [page, setPage] = useState(1);
  const dSearch = useDebounced(search);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF((s) => ({ ...s, [k]: e.target.value }));
    setPage(1);
  };
  const filters = { search: dSearch, ...f };

  const q = useQuery({
    queryKey: ['sales', filters, page],
    queryFn: () => api.get<Paged<Sale, { totalAmount: string; totalLitres: string }>>('/sales', { ...filters, page, pageSize: 15 }),
    placeholderData: keepPreviousData,
  });
  const fuel = useQuery({ queryKey: ['fuel-types'], queryFn: () => api.get<{ data: FuelType[] }>('/fuel-types').then((r) => r.data) });
  const staff = useQuery({ queryKey: ['staff', 'lite'], enabled: isMgr, queryFn: () => api.get<{ data: StaffLite[] }>('/staff', { role: 'ATTENDANT' }).then((r) => r.data) });

  const exportCsv = async () => {
    try {
      await api.download('/reports/sales/export', filters);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <>
      <PageHeader
        title={user?.role === 'ATTENDANT' ? 'My sales' : 'Sales'}
        subtitle="Searchable history of recorded fuel sales."
        actions={
          isMgr && (
            <Button variant="secondary" onClick={exportCsv}>
              <Download className="size-4" /> Export CSV
            </Button>
          )
        }
      />
      <Card padded={false}>
        <div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
            <input aria-label="Search sales" placeholder={isMgr ? 'Search reference or attendant' : 'Search reference'} className={`${inputCls} pl-9`} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          </div>
          <DateRange className="sm:col-span-2 lg:col-span-full" label="Sale date" from={f.from} to={f.to} onChange={(d) => { setF((s) => ({ ...s, ...d })); setPage(1); }} />
          <select aria-label="Fuel type" className={inputCls} value={f.fuelTypeId} onChange={set('fuelTypeId')}>
            <option value="">All fuels</option>
            {fuel.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <select aria-label="Payment method" className={inputCls} value={f.paymentMethod} onChange={set('paymentMethod')}>
            <option value="">All payments</option>
            {(Object.keys(paymentLabel) as PaymentMethod[]).map((m) => (
              <option key={m} value={m}>
                {paymentLabel[m]}
              </option>
            ))}
          </select>
          {isMgr && (
            <select aria-label="Attendant" className={`${inputCls} lg:col-span-2`} value={f.attendantId} onChange={set('attendantId')}>
              <option value="">All attendants</option>
              {staff.data?.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.fullName}
                </option>
              ))}
            </select>
          )}
        </div>

        <QueryBoundary
          isLoading={q.isLoading}
          error={q.error}
          onRetry={() => q.refetch()}
          isEmpty={q.data?.data.length === 0}
          empty={<EmptyState title="No sales found" message="Try changing or clearing the filters." />}
        >
          <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-slate-100 bg-slate-50 px-5 py-2 text-sm text-slate-600">
            <span>
              {q.data?.meta.total} sale{q.data?.meta.total === 1 ? '' : 's'}
            </span>
            <span>
              Litres: <strong>{litres(q.data?.meta.totalLitres)}</strong>
            </span>
            <span>
              Revenue: <strong>{rwf(q.data?.meta.totalAmount)}</strong>
            </span>
          </div>
          <Table>
            <thead>
              <tr>
                <Th>Reference</Th>
                <Th>Date</Th>
                <Th>Fuel / pump</Th>
                {isMgr && <Th>Attendant</Th>}
                <Th right>Litres</Th>
                <Th right>Unit price</Th>
                <Th right>Total</Th>
                <Th>Payment</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.data.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <Td>
                    <Link to={`/sales/${s.id}`} className="font-medium text-orange-700 hover:underline">
                      {s.saleReference}
                    </Link>
                  </Td>
                  <Td>{dateTime(s.soldAt)}</Td>
                  <Td>
                    {s.fuelType.name} · P{s.pump.pumpNumber}
                  </Td>
                  {isMgr && <Td>{s.attendant.fullName}</Td>}
                  <Td right>{number(s.quantityLitres)}</Td>
                  <Td right>{rwf(s.unitPriceAtSale)}</Td>
                  <Td right>{rwf(s.totalAmount)}</Td>
                  <Td>
                    <Badge>{paymentLabel[s.paymentMethod]}</Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {q.data && <Pagination meta={q.data.meta} onPage={setPage} />}
        </QueryBoundary>
      </Card>
    </>
  );
}
