import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ActiveBadge, StockBadge } from '../components/badges';
import { Field, FormError, inputCls, zNonNegative, zPositive } from '../components/forms';
import { ConfirmDialog, Modal } from '../components/Modal';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { Button, Card, cn, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, litres } from '../lib/format';
import type { FuelType, StockStatus, Tank } from '../lib/types';
import { useApiMutation } from '../lib/useApiMutation';

interface InventoryData {
  tanks: Tank[];
  byFuelType: { fuelType: string; code: string; quantityLitres: string; capacityLitres: string; tanks: number }[];
}
interface HistoryEvent {
  kind: 'SALE' | 'DELIVERY';
  id: string;
  at: string;
  litresChange: string;
  description: string;
}

const base = z.object({
  name: z.string().trim().min(2, 'At least 2 characters').max(60),
  capacityLitres: zPositive('Capacity'),
  lowStockThresholdLitres: zNonNegative('Threshold'),
});
const createSchema = base.extend({ fuelTypeId: z.string().min(1, 'Select a fuel type'), currentQuantityLitres: zNonNegative('Opening quantity') });
type CreateValues = z.infer<typeof createSchema>;
type EditValues = z.infer<typeof base>;

const cross = (v: { capacityLitres: string; lowStockThresholdLitres: string; currentQuantityLitres?: string }) =>
  Number(v.lowStockThresholdLitres) <= Number(v.capacityLitres) && (v.currentQuantityLitres === undefined || Number(v.currentQuantityLitres) <= Number(v.capacityLitres));

function CreateTankModal({ onClose }: { onClose: () => void }) {
  const fuel = useQuery({ queryKey: ['fuel-types'], queryFn: () => api.get<{ data: FuelType[] }>('/fuel-types').then((r) => r.data) });
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<CreateValues>({ resolver: zodResolver(createSchema), defaultValues: { currentQuantityLitres: '0', lowStockThresholdLitres: '0' } });
  const { m, error } = useApiMutation((v: CreateValues) => api.post('/tanks', v), 'Tank created', onClose);
  return (
    <Modal title="Register tank" onClose={onClose}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={handleSubmit((v) => {
          if (Number(v.currentQuantityLitres) > Number(v.capacityLitres)) return setError('currentQuantityLitres', { message: 'Cannot exceed capacity' });
          if (!cross(v)) return setError('lowStockThresholdLitres', { message: 'Cannot exceed capacity' });
          m.mutate(v);
        })}
      >
        <FormError message={error} />
        <Field label="Tank name" error={errors.name?.message}>
          <input className={inputCls} placeholder="Tank 5" {...register('name')} />
        </Field>
        <Field label="Fuel type" error={errors.fuelTypeId?.message} hint="A tank stores one fuel type and it cannot be changed later.">
          <select className={inputCls} {...register('fuelTypeId')}>
            <option value="">Select…</option>
            {fuel.data
              ?.filter((f) => f.isActive)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Capacity (L)" error={errors.capacityLitres?.message}>
            <input inputMode="decimal" className={inputCls} {...register('capacityLitres')} />
          </Field>
          <Field label="Opening stock (L)" error={errors.currentQuantityLitres?.message}>
            <input inputMode="decimal" className={inputCls} {...register('currentQuantityLitres')} />
          </Field>
          <Field label="Low-stock alert (L)" error={errors.lowStockThresholdLitres?.message}>
            <input inputMode="decimal" className={inputCls} {...register('lowStockThresholdLitres')} />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Register tank
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EditTankModal({ tank, onClose }: { tank: Tank; onClose: () => void }) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<EditValues>({
    resolver: zodResolver(base),
    defaultValues: { name: tank.name, capacityLitres: String(Number(tank.capacityLitres)), lowStockThresholdLitres: String(Number(tank.lowStockThresholdLitres)) },
  });
  const { m, error } = useApiMutation((v: EditValues) => api.patch(`/tanks/${tank.id}`, v), 'Tank updated', onClose);
  return (
    <Modal title={`Edit ${tank.name}`} onClose={onClose}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={handleSubmit((v) => {
          if (Number(v.capacityLitres) < Number(tank.currentQuantityLitres)) return setError('capacityLitres', { message: `Cannot be below current stock (${litres(tank.currentQuantityLitres)})` });
          if (!cross(v)) return setError('lowStockThresholdLitres', { message: 'Cannot exceed capacity' });
          m.mutate(v);
        })}
      >
        <FormError message={error} />
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Stores <strong>{tank.fuelType.name}</strong> · currently {litres(tank.currentQuantityLitres)}. Stock changes only through sales and deliveries.
        </p>
        <Field label="Tank name" error={errors.name?.message}>
          <input className={inputCls} {...register('name')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Capacity (L)" error={errors.capacityLitres?.message}>
            <input inputMode="decimal" className={inputCls} {...register('capacityLitres')} />
          </Field>
          <Field label="Low-stock alert (L)" error={errors.lowStockThresholdLitres?.message}>
            <input inputMode="decimal" className={inputCls} {...register('lowStockThresholdLitres')} />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function HistoryModal({ tank, onClose }: { tank: Tank; onClose: () => void }) {
  const q = useQuery({ queryKey: ['tanks', tank.id, 'history'], queryFn: () => api.get<{ data: HistoryEvent[] }>(`/tanks/${tank.id}/history`).then((r) => r.data) });
  return (
    <Modal title={`${tank.name} – inventory history`} onClose={onClose} wide>
      <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={q.data?.length === 0} empty={<EmptyState title="No movements yet" message="Sales and deliveries for this tank will be listed here." />}>
        <ul className="divide-y divide-slate-100">
          {q.data?.map((e) => {
            const out = Number(e.litresChange) < 0;
            return (
              <li key={`${e.kind}-${e.id}`} className="flex items-center gap-3 py-2.5">
                <span className={cn('flex size-8 items-center justify-center rounded-full', out ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600')}>
                  {out ? <ArrowDownRight className="size-4" /> : <ArrowUpRight className="size-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-slate-800">{e.description}</p>
                  <p className="text-xs text-slate-500">{dateTime(e.at)}</p>
                </div>
                <span className={cn('text-sm font-semibold tabular-nums', out ? 'text-red-600' : 'text-emerald-600')}>
                  {out ? '' : '+'}
                  {litres(e.litresChange)}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs text-slate-500">Showing the most recent 50 movements.</p>
      </QueryBoundary>
    </Modal>
  );
}

export default function Inventory() {
  const q = useQuery({ queryKey: ['inventory'], queryFn: () => api.get<{ data: InventoryData }>('/inventory').then((r) => r.data), refetchInterval: 30_000 });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Tank | null>(null);
  const [history, setHistory] = useState<Tank | null>(null);
  const [toggling, setToggling] = useState<Tank | null>(null);
  const toggle = useApiMutation((t: Tank) => api.patch(`/tanks/${t.id}`, { isActive: !t.isActive }), 'Tank updated', () => setToggling(null));
  const bar: Record<StockStatus, string> = { NORMAL: 'bg-emerald-600', LOW_STOCK: 'bg-amber-500', EMPTY: 'bg-red-600' };

  return (
    <>
      <PageHeader
        title="Inventory"
        subtitle="Live tank levels. Stock increases with deliveries and decreases with sales."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" /> Register tank
          </Button>
        }
      />
      <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        {q.data && (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {q.data.byFuelType.map((f) => (
                <div key={f.code} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <p className="text-sm text-slate-500">{f.fuelType} (all tanks)</p>
                  <p className="mt-2 text-2xl font-semibold">{litres(f.quantityLitres)}</p>
                  <p className="text-xs text-slate-500">
                    of {litres(f.capacityLitres)} · {f.tanks} tank{f.tanks === 1 ? '' : 's'}
                  </p>
                </div>
              ))}
            </div>
            <Card padded={false}>
              {q.data.tanks.length === 0 ? (
                <EmptyState title="No tanks registered" action={<Button onClick={() => setCreating(true)}>Register tank</Button>} />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Tank</Th>
                      <Th>Fuel</Th>
                      <Th>Level</Th>
                      <Th right>Quantity</Th>
                      <Th right>Capacity</Th>
                      <Th right>Alert at</Th>
                      <Th>Status</Th>
                      <Th right>Actions</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.tanks.map((t) => (
                      <tr key={t.id} className={cn(!t.isActive && 'opacity-60')}>
                        <Td className="font-medium text-slate-900">
                          {t.name} {!t.isActive && <ActiveBadge active={false} />}
                        </Td>
                        <Td>{t.fuelType.name}</Td>
                        <Td>
                          <div className="h-2 w-28 rounded-full bg-slate-100" role="progressbar" aria-valuenow={t.fillPercent} aria-valuemin={0} aria-valuemax={100} aria-label={`${t.name} level`}>
                            <div className={cn('h-2 rounded-full', bar[t.stockStatus])} style={{ width: `${Math.min(100, t.fillPercent)}%` }} />
                          </div>
                          <span className="text-xs text-slate-500">{t.fillPercent}%</span>
                        </Td>
                        <Td right>{litres(t.currentQuantityLitres)}</Td>
                        <Td right>{litres(t.capacityLitres)}</Td>
                        <Td right>{litres(t.lowStockThresholdLitres)}</Td>
                        <Td>
                          <StockBadge status={t.stockStatus} />
                        </Td>
                        <Td right>
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="secondary" onClick={() => setHistory(t)}>
                              History
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => setEditing(t)}>
                              Edit
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setToggling(t)}>
                              {t.isActive ? 'Deactivate' : 'Activate'}
                            </Button>
                          </div>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          </div>
        )}
      </QueryBoundary>
      {creating && <CreateTankModal onClose={() => setCreating(false)} />}
      {editing && <EditTankModal tank={editing} onClose={() => setEditing(null)} />}
      {history && <HistoryModal tank={history} onClose={() => setHistory(null)} />}
      {toggling && (
        <ConfirmDialog
          danger={toggling.isActive}
          title={toggling.isActive ? 'Deactivate tank' : 'Activate tank'}
          confirmLabel={toggling.isActive ? 'Deactivate' : 'Activate'}
          loading={toggle.m.isPending}
          message={toggling.isActive ? `${toggling.name} will stop accepting deliveries and sales. Its pumps must be out of service or moved first.` : `${toggling.name} will be available again.`}
          onCancel={() => setToggling(null)}
          onConfirm={() => toggle.m.mutate(toggling)}
        />
      )}
    </>
  );
}
