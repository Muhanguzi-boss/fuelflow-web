import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { PumpBadge } from '../components/badges';
import { Field, FormError, inputCls } from '../components/forms';
import { ConfirmDialog, Modal } from '../components/Modal';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { Button, Card, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { litres, rwf } from '../lib/format';
import type { Pump, Tank } from '../lib/types';
import { useApiMutation } from '../lib/useApiMutation';

const schema = z.object({
  pumpNumber: z.coerce.number({ invalid_type_error: 'Enter a number' }).int().min(1, 'Must be at least 1').max(999),
  tankId: z.string().min(1, 'Select a tank'),
  status: z.enum(['ACTIVE', 'OUT_OF_SERVICE']),
});
type FormValues = z.infer<typeof schema>;

type PumpFull = Pump & { tank: { id: string; name: string } };

function PumpModal({ pump, onClose }: { pump?: PumpFull; onClose: () => void }) {
  const tanks = useQuery({ queryKey: ['tanks'], queryFn: () => api.get<{ data: Tank[] }>('/tanks').then((r) => r.data) });
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: pump ? { pumpNumber: pump.pumpNumber, tankId: pump.tankId, status: pump.status } : { pumpNumber: undefined, tankId: '', status: 'ACTIVE' },
  });
  const { m, error } = useApiMutation((v: FormValues) => (pump ? api.patch(`/pumps/${pump.id}`, v) : api.post('/pumps', v)), pump ? 'Pump updated' : 'Pump created', onClose);
  const tank = tanks.data?.find((t) => t.id === watch('tankId'));
  return (
    <Modal title={pump ? `Edit pump ${pump.pumpNumber}` : 'New pump'} onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <FormError message={error} />
        <Field label="Pump number" error={errors.pumpNumber?.message}>
          <input type="number" min={1} className={inputCls} {...register('pumpNumber')} />
        </Field>
        <Field label="Supplying tank" error={errors.tankId?.message} hint={tank ? `Dispenses ${tank.fuelType.name} (determined by the tank).` : undefined}>
          <select className={inputCls} {...register('tankId')}>
            <option value="">Select…</option>
            {tanks.data
              ?.filter((t) => t.isActive || t.id === pump?.tankId)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} – {t.fuelType.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Status">
          <select className={inputCls} {...register('status')}>
            <option value="ACTIVE">Active</option>
            <option value="OUT_OF_SERVICE">Out of service</option>
          </select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            {pump ? 'Save' : 'Create'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Pumps() {
  const q = useQuery({ queryKey: ['pumps'], queryFn: () => api.get<{ data: PumpFull[] }>('/pumps').then((r) => r.data) });
  const [editing, setEditing] = useState<PumpFull | 'new' | null>(null);
  const [toggling, setToggling] = useState<PumpFull | null>(null);
  const toggle = useApiMutation(
    (p: PumpFull) => api.patch(`/pumps/${p.id}`, { status: p.status === 'ACTIVE' ? 'OUT_OF_SERVICE' : 'ACTIVE' }),
    'Pump status updated',
    () => setToggling(null),
  );

  return (
    <>
      <PageHeader
        title="Pumps"
        subtitle="A pump draws from one tank and dispenses that tank's fuel type."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" /> New pump
          </Button>
        }
      />
      <Card padded={false}>
        <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={q.data?.length === 0} empty={<EmptyState title="No pumps yet" action={<Button onClick={() => setEditing('new')}>Add pump</Button>} />}>
          <Table>
            <thead>
              <tr>
                <Th>Pump</Th>
                <Th>Fuel</Th>
                <Th>Tank</Th>
                <Th right>Price / litre</Th>
                <Th right>Available</Th>
                <Th>Status</Th>
                <Th right>Actions</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.map((p) => (
                <tr key={p.id}>
                  <Td className="font-medium text-slate-900">Pump {p.pumpNumber}</Td>
                  <Td>{p.fuelType.name}</Td>
                  <Td>{p.tank.name}</Td>
                  <Td right>{rwf(p.fuelType.currentUnitPrice)}</Td>
                  <Td right>{litres(p.availableLitres)}</Td>
                  <Td>
                    <PumpBadge status={p.status} />
                  </Td>
                  <Td right>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setEditing(p)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setToggling(p)}>
                        {p.status === 'ACTIVE' ? 'Take out of service' : 'Activate'}
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </QueryBoundary>
      </Card>
      {editing && <PumpModal pump={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {toggling && (
        <ConfirmDialog
          danger={toggling.status === 'ACTIVE'}
          title={toggling.status === 'ACTIVE' ? 'Take pump out of service' : 'Activate pump'}
          confirmLabel={toggling.status === 'ACTIVE' ? 'Take out of service' : 'Activate'}
          loading={toggle.m.isPending}
          message={toggling.status === 'ACTIVE' ? `Pump ${toggling.pumpNumber} will no longer be available for sales.` : `Pump ${toggling.pumpNumber} will be available for sales again.`}
          onCancel={() => setToggling(null)}
          onConfirm={() => toggle.m.mutate(toggling)}
        />
      )}
    </>
  );
}
