import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { DateRange } from '../components/DateRange';
import { Field, FormError, inputCls, zNonNegative, zPositive } from '../components/forms';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { Button, Card, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import { dateTime, litres, number, rwf, toLocalInput } from '../lib/format';
import type { Delivery, Paged, Supplier, Tank } from '../lib/types';
import { useApiMutation } from '../lib/useApiMutation';

const schema = z.object({
  supplierId: z.string().min(1, 'Select a supplier'),
  tankId: z.string().min(1, 'Select a tank'),
  quantityLitres: zPositive('Quantity'),
  unitCost: zNonNegative('Unit cost'),
  invoiceReference: z.string().trim().min(1, 'Required').max(60),
  deliveredAt: z.string().min(1, 'Required'),
});
type FormValues = z.infer<typeof schema>;

function DeliveryModal({ onClose }: { onClose: () => void }) {
  const suppliers = useQuery({ queryKey: ['suppliers', 'active'], queryFn: () => api.get<{ data: Supplier[] }>('/suppliers', { active: 'true' }).then((r) => r.data) });
  const tanks = useQuery({ queryKey: ['tanks'], queryFn: () => api.get<{ data: Tank[] }>('/tanks').then((r) => r.data) });
  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { deliveredAt: toLocalInput(new Date()) } });
  const tank = tanks.data?.find((t) => t.id === watch('tankId'));
  const room = tank ? Number(tank.capacityLitres) - Number(tank.currentQuantityLitres) : null;
  const qty = Number(watch('quantityLitres')) || 0;
  const cost = Number(watch('unitCost')) || 0;

  const { m, error } = useApiMutation(
    (v: FormValues) => api.post('/deliveries', { ...v, fuelTypeId: tank!.fuelTypeId, deliveredAt: new Date(v.deliveredAt).toISOString() }),
    'Delivery recorded and stock updated',
    onClose,
  );
  return (
    <Modal title="Record fuel delivery" onClose={onClose}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={handleSubmit((v) => {
          if (room !== null && Number(v.quantityLitres) > room) return setError('quantityLitres', { message: `Exceeds free capacity (${litres(room)})` });
          m.mutate(v);
        })}
      >
        <FormError message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Supplier" error={errors.supplierId?.message}>
            <select className={inputCls} {...register('supplierId')}>
              <option value="">Select…</option>
              {suppliers.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Destination tank" error={errors.tankId?.message}>
            <select className={inputCls} {...register('tankId')}>
              <option value="">Select…</option>
              {tanks.data
                ?.filter((t) => t.isActive)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} – {t.fuelType.name}
                  </option>
                ))}
            </select>
          </Field>
        </div>
        {tank && (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            Fuel type: <strong>{tank.fuelType.name}</strong> · Free capacity: <strong>{litres(room)}</strong>
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Quantity delivered (L)" error={errors.quantityLitres?.message}>
            <input inputMode="decimal" className={inputCls} {...register('quantityLitres')} />
          </Field>
          <Field label="Unit cost (RWF / L)" error={errors.unitCost?.message}>
            <input inputMode="decimal" className={inputCls} {...register('unitCost')} />
          </Field>
          <Field label="Invoice reference" error={errors.invoiceReference?.message}>
            <input className={inputCls} {...register('invoiceReference')} />
          </Field>
          <Field label="Delivery date & time" error={errors.deliveredAt?.message}>
            <input type="datetime-local" className={inputCls} {...register('deliveredAt')} />
          </Field>
        </div>
        {qty > 0 && cost > 0 && <p className="text-sm text-slate-600">Estimated total cost: <strong>{rwf(Math.round(qty * cost))}</strong></p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Record delivery
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Deliveries() {
  const [search, setSearch] = useState('');
  const d = useDebounced(search);
  const [f, setF] = useState({ supplierId: '', tankId: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF((s) => ({ ...s, [k]: e.target.value }));
    setPage(1);
  };
  const q = useQuery({ queryKey: ['deliveries', d, f, page], queryFn: () => api.get<Paged<Delivery>>('/deliveries', { search: d, ...f, page, pageSize: 15 }), placeholderData: keepPreviousData });
  const suppliers = useQuery({ queryKey: ['suppliers', ''], queryFn: () => api.get<{ data: Supplier[] }>('/suppliers').then((r) => r.data) });
  const tanks = useQuery({ queryKey: ['tanks'], queryFn: () => api.get<{ data: Tank[] }>('/tanks').then((r) => r.data) });

  return (
    <>
      <PageHeader
        title="Fuel deliveries"
        subtitle="Recording a delivery adds the litres to the destination tank."
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="size-4" /> Record delivery
          </Button>
        }
      />
      <Card padded={false}>
        <div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
            <input aria-label="Search deliveries" placeholder="Invoice or supplier" className={`${inputCls} pl-9`} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          </div>
          <select aria-label="Supplier" className={inputCls} value={f.supplierId} onChange={set('supplierId')}>
            <option value="">All suppliers</option>
            {suppliers.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select aria-label="Tank" className={inputCls} value={f.tankId} onChange={set('tankId')}>
            <option value="">All tanks</option>
            {tanks.data?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <DateRange className="sm:col-span-2 lg:col-span-full" label="Delivery date" from={f.from} to={f.to} onChange={(d) => { setF((s) => ({ ...s, ...d })); setPage(1); }} />
        </div>
        <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={q.data?.data.length === 0} empty={<EmptyState title="No deliveries found" message="Record a delivery or adjust the filters." />}>
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Supplier</Th>
                <Th>Tank / fuel</Th>
                <Th>Invoice</Th>
                <Th right>Litres</Th>
                <Th right>Unit cost</Th>
                <Th right>Total cost</Th>
                <Th>Recorded by</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.data.map((x) => (
                <tr key={x.id}>
                  <Td>{dateTime(x.deliveredAt)}</Td>
                  <Td className="font-medium text-slate-900">{x.supplier.name}</Td>
                  <Td>
                    {x.tank.name} · {x.fuelType.name}
                  </Td>
                  <Td>{x.invoiceReference}</Td>
                  <Td right>{number(x.quantityLitres)}</Td>
                  <Td right>{rwf(x.unitCost)}</Td>
                  <Td right>{rwf(x.totalCost)}</Td>
                  <Td>{x.recordedBy.fullName}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {q.data && <Pagination meta={q.data.meta} onPage={setPage} />}
        </QueryBoundary>
      </Card>
      {open && <DeliveryModal onClose={() => setOpen(false)} />}
    </>
  );
}
