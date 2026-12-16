import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, CreditCard, Smartphone } from 'lucide-react';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { ConfirmDialog } from '../components/Modal';
import { Field, FormError, inputCls, zPositive } from '../components/forms';
import { EmptyState, QueryBoundary } from '../components/states';
import { useToast } from '../components/Toast';
import { Button, Card, cn, PageHeader } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { litres, number, paymentLabel, rwf } from '../lib/format';
import type { PaymentMethod, Pump, Sale, Shift } from '../lib/types';

const schema = z.object({
  pumpId: z.string().min(1, 'Select a pump'),
  quantityLitres: zPositive('Quantity').refine((v) => !/\.\d{4,}/.test(v), 'At most 3 decimal places'),
  paymentMethod: z.enum(['CASH', 'MOBILE_MONEY', 'CARD']),
});
type Values = z.infer<typeof schema>;

const payIcons: Record<PaymentMethod, typeof Banknote> = { CASH: Banknote, MOBILE_MONEY: Smartphone, CARD: CreditCard };

export default function NewSale() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState<Values | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per sale attempt: a double-click or network retry returns the same sale instead of selling twice.
  const idemKey = useRef(crypto.randomUUID());

  const shift = useQuery({ queryKey: ['shifts', 'current'], queryFn: () => api.get<{ data: Shift | null }>('/shifts/current').then((r) => r.data) });
  const pumps = useQuery({ queryKey: ['pumps'], queryFn: () => api.get<{ data: Pump[] }>('/pumps').then((r) => r.data), refetchInterval: 20_000 });

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { pumpId: '', quantityLitres: '', paymentMethod: 'CASH' } });
  const pumpId = watch('pumpId');
  const qty = watch('quantityLitres');
  const payment = watch('paymentMethod');
  const pump = pumps.data?.find((p) => p.id === pumpId);

  const unavailable = (p: Pump) => p.status !== 'ACTIVE' || !p.fuelType.isActive || Number(p.availableLitres) <= 0;
  const price = pump ? Number(pump.fuelType.currentUnitPrice) : 0;
  const qtyNum = /^\d+(\.\d+)?$/.test(qty) ? Number(qty) : 0;
  const provisional = Math.round(qtyNum * price);

  const sell = useMutation({
    mutationFn: (v: Values) =>
      api.post<{ data: Sale }>('/sales', { pumpId: v.pumpId, fuelTypeId: pump?.fuelTypeId, quantityLitres: v.quantityLitres, paymentMethod: v.paymentMethod, idempotencyKey: idemKey.current }),
    onSuccess: (r) => {
      idemKey.current = crypto.randomUUID();
      void qc.invalidateQueries();
      toast.success(`Sale ${r.data.saleReference} recorded`);
      navigate(`/sales/${r.data.id}`, { state: { justSold: true } });
    },
    onError: (e) => {
      setConfirm(null);
      setServerError(errorMessage(e));
      toast.error(errorMessage(e));
      void qc.invalidateQueries({ queryKey: ['pumps'] });
      void qc.invalidateQueries({ queryKey: ['shifts'] });
    },
  });

  const onReview = handleSubmit((v) => {
    setServerError(null);
    if (pump && Number(v.quantityLitres) > Number(pump.availableLitres)) {
      setServerError(`Only ${litres(pump.availableLitres)} available for this pump.`);
      return;
    }
    setConfirm(v);
  });

  return (
    <>
      <PageHeader title="New fuel sale" subtitle="Select a pump, enter the litres dispensed and confirm the payment method." />
      <QueryBoundary isLoading={shift.isLoading || pumps.isLoading} error={shift.error || pumps.error} onRetry={() => { void shift.refetch(); void pumps.refetch(); }}>
        {!shift.data ? (
          <Card>
            <EmptyState
              title="You don't have an active shift"
              message="Sales can only be recorded during an active shift. Start your assigned shift first."
              action={
                <Link to="/shifts">
                  <Button>Go to my shifts</Button>
                </Link>
              }
            />
          </Card>
        ) : (
          <form onSubmit={onReview} className="grid gap-6 lg:grid-cols-3" noValidate>
            <div className="space-y-6 lg:col-span-2">
              <Card title="1. Pump">
                {errors.pumpId && <p className="mb-2 text-sm text-red-600">{errors.pumpId.message}</p>}
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {pumps.data?.map((p) => {
                    const off = unavailable(p);
                    return (
                      <button
                        type="button"
                        key={p.id}
                        disabled={off}
                        aria-pressed={pumpId === p.id}
                        onClick={() => setValue('pumpId', p.id, { shouldValidate: true })}
                        className={cn('rounded-xl border p-4 text-left transition', pumpId === p.id ? 'border-orange-700 bg-orange-50 ring-2 ring-orange-700' : 'border-slate-200 bg-white hover:border-slate-300', off && 'cursor-not-allowed bg-slate-50 opacity-60')}
                      >
                        <span className="flex items-center justify-between">
                          <span className="text-base font-semibold">Pump {p.pumpNumber}</span>
                          {p.status !== 'ACTIVE' && <span className="text-xs font-medium text-red-600">Out of service</span>}
                          {p.status === 'ACTIVE' && Number(p.availableLitres) <= 0 && <span className="text-xs font-medium text-red-600">Empty</span>}
                          {p.status === 'ACTIVE' && !p.fuelType.isActive && <span className="text-xs font-medium text-red-600">Fuel disabled</span>}
                        </span>
                        <span className="mt-1 block text-sm text-slate-600">{p.fuelType.name}</span>
                        <span className="mt-2 block text-sm font-medium text-slate-900">{rwf(p.fuelType.currentUnitPrice)} / L</span>
                        <span className="block text-xs text-slate-500">{litres(p.availableLitres)} available</span>
                      </button>
                    );
                  })}
                </div>
                {pumps.data?.length === 0 && <EmptyState title="No pumps configured" message="Ask a manager to add pumps." />}
              </Card>

              <Card title="2. Quantity & payment">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Quantity (litres)" error={errors.quantityLitres?.message}>
                    <input inputMode="decimal" placeholder="e.g. 25.5" className={inputCls} {...register('quantityLitres')} />
                  </Field>
                </div>
                <fieldset className="mt-4">
                  <legend className="mb-1 text-sm font-medium text-slate-700">Payment method</legend>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {(Object.keys(paymentLabel) as PaymentMethod[]).map((m) => {
                      const Icon = payIcons[m];
                      return (
                        <label key={m} className={cn('flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm font-medium', payment === m ? 'border-orange-700 bg-orange-50 ring-1 ring-orange-700' : 'border-slate-200 hover:border-slate-300')}>
                          <input type="radio" value={m} className="sr-only" {...register('paymentMethod')} />
                          <Icon className="size-4" /> {paymentLabel[m]}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </Card>
            </div>

            <div>
              <Card title="Summary" className="lg:sticky lg:top-24">
                <dl className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Pump</dt>
                    <dd className="font-medium">{pump ? `Pump ${pump.pumpNumber}` : '—'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Fuel</dt>
                    <dd className="font-medium">{pump?.fuelType.name ?? '—'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Unit price</dt>
                    <dd className="font-medium">{pump ? rwf(pump.fuelType.currentUnitPrice) : '—'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Quantity</dt>
                    <dd className="font-medium">{qtyNum ? litres(qtyNum) : '—'}</dd>
                  </div>
                  <div className="flex justify-between border-t border-slate-100 pt-3 text-base">
                    <dt className="font-semibold">Total (provisional)</dt>
                    <dd className="font-semibold text-orange-700">{pump && qtyNum ? rwf(provisional) : '—'}</dd>
                  </div>
                </dl>
                <p className="mt-2 text-xs text-slate-500">The server recalculates the final amount using the current price.</p>
                <div className="mt-4 space-y-3">
                  <FormError message={serverError} />
                  <Button type="submit" className="w-full">
                    Review sale
                  </Button>
                </div>
              </Card>
            </div>
          </form>
        )}
      </QueryBoundary>

      {confirm && pump && (
        <ConfirmDialog
          title="Confirm sale"
          confirmLabel="Record sale"
          loading={sell.isPending}
          onCancel={() => setConfirm(null)}
          onConfirm={() => sell.mutate(confirm)}
          message={
            <div className="space-y-1">
              <p>
                <strong>{number(confirm.quantityLitres)} L</strong> of {pump.fuelType.name} from pump {pump.pumpNumber}
              </p>
              <p>
                Estimated total <strong>{rwf(provisional)}</strong> · {paymentLabel[confirm.paymentMethod]}
              </p>
            </div>
          }
        />
      )}
    </>
  );
}
