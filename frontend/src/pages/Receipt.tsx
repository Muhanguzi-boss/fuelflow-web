import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Flame, Printer } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { QueryBoundary } from '../components/states';
import { Button } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, litres, paymentLabel, rwf } from '../lib/format';
import type { Sale } from '../lib/types';

export default function Receipt() {
  const { id } = useParams();
  const justSold = (useLocation().state as { justSold?: boolean } | null)?.justSold;
  const q = useQuery({ queryKey: ['sale', id], queryFn: () => api.get<{ data: Sale }>(`/sales/${id}`).then((r) => r.data) });
  const s = q.data;

  const rows: [string, string][] = s
    ? [
        ['Date & time', dateTime(s.soldAt)],
        ['Fuel type', s.fuelType.name],
        ['Pump', `Pump ${s.pump.pumpNumber}`],
        ['Quantity', litres(s.quantityLitres)],
        ['Unit price', `${rwf(s.unitPriceAtSale)} / L`],
        ['Payment method', paymentLabel[s.paymentMethod]],
        ['Attendant', s.attendant.fullName],
      ]
    : [];

  return (
    <div className="mx-auto max-w-md">
      <div className="no-print mb-4 flex items-center justify-between">
        <Link to="/sales" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
          <ArrowLeft className="size-4" /> Sales
        </Link>
        {s && (
          <Button variant="secondary" onClick={() => window.print()}>
            <Printer className="size-4" /> Print
          </Button>
        )}
      </div>
      <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        {s && (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            {justSold && (
              <div className="no-print mb-4 flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                <CheckCircle2 className="size-4" /> Sale recorded successfully
              </div>
            )}
            <div className="mb-4 flex items-center gap-3 border-b border-dashed border-slate-300 pb-4">
              <span className="flex size-10 items-center justify-center rounded-lg bg-orange-700 text-white">
                <Flame className="size-5" />
              </span>
              <div>
                <p className="font-semibold">FuelFlow Petrol Station</p>
                <p className="text-xs text-slate-500">Sales receipt</p>
              </div>
            </div>
            <p className="text-xs uppercase tracking-wide text-slate-500">Receipt no.</p>
            <p className="mb-4 font-mono text-lg font-semibold">{s.saleReference}</p>
            <dl className="space-y-2 text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="text-right font-medium text-slate-900">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex items-baseline justify-between border-t border-dashed border-slate-300 pt-4">
              <span className="font-semibold">Total</span>
              <span className="text-2xl font-bold text-slate-900">{rwf(s.totalAmount)}</span>
            </div>
            <p className="mt-6 text-center text-xs text-slate-400">Thank you for your business</p>
          </div>
        )}
      </QueryBoundary>
    </div>
  );
}
