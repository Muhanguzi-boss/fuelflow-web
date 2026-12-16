import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ActiveBadge } from '../components/badges';
import { Field, FormError, inputCls, zPositive } from '../components/forms';
import { ConfirmDialog, Modal } from '../components/Modal';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { Button, Card, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { rwf } from '../lib/format';
import type { FuelType } from '../lib/types';
import { useApiMutation } from '../lib/useApiMutation';

const createSchema = z.object({
  name: z.string().trim().min(2, 'At least 2 characters').max(60),
  code: z.string().trim().min(2, 'At least 2 characters').max(12).regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, - and _ only'),
  currentUnitPrice: zPositive('Price'),
});
const priceSchema = z.object({ currentUnitPrice: zPositive('Price') });

function CreateModal({ onClose }: { onClose: () => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof createSchema>>({ resolver: zodResolver(createSchema) });
  const { m, error } = useApiMutation((v: z.infer<typeof createSchema>) => api.post('/fuel-types', v), 'Fuel type created', onClose);
  return (
    <Modal title="New fuel type" onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <FormError message={error} />
        <Field label="Name" error={errors.name?.message}>
          <input className={inputCls} placeholder="Petrol" {...register('name')} />
        </Field>
        <Field label="Code" error={errors.code?.message} hint="Short unique code, e.g. PET">
          <input className={`${inputCls} uppercase`} {...register('code')} />
        </Field>
        <Field label="Price per litre (RWF)" error={errors.currentUnitPrice?.message}>
          <input inputMode="decimal" className={inputCls} {...register('currentUnitPrice')} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Create
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PriceModal({ fuel, onClose }: { fuel: FuelType; onClose: () => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof priceSchema>>({ resolver: zodResolver(priceSchema), defaultValues: { currentUnitPrice: String(Number(fuel.currentUnitPrice)) } });
  const { m, error } = useApiMutation((v: z.infer<typeof priceSchema>) => api.patch(`/fuel-types/${fuel.id}`, v), 'Price updated', onClose);
  return (
    <Modal title={`Update ${fuel.name} price`} onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <FormError message={error} />
        <p className="text-sm text-slate-600">
          Current price: <strong>{rwf(fuel.currentUnitPrice)}</strong> per litre. The new price applies to future sales only; past sales keep the price they were sold at.
        </p>
        <Field label="New price per litre (RWF)" error={errors.currentUnitPrice?.message}>
          <input inputMode="decimal" className={inputCls} autoFocus {...register('currentUnitPrice')} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Save price
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function FuelTypes() {
  const q = useQuery({ queryKey: ['fuel-types'], queryFn: () => api.get<{ data: FuelType[] }>('/fuel-types').then((r) => r.data) });
  const [creating, setCreating] = useState(false);
  const [pricing, setPricing] = useState<FuelType | null>(null);
  const [toggling, setToggling] = useState<FuelType | null>(null);
  const toggle = useApiMutation((f: FuelType) => api.patch(`/fuel-types/${f.id}`, { isActive: !f.isActive }), 'Fuel type updated', () => setToggling(null));

  return (
    <>
      <PageHeader
        title="Fuel types & prices"
        subtitle="Prices are in Rwandan francs (RWF) per litre."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" /> New fuel type
          </Button>
        }
      />
      <Card padded={false}>
        <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={q.data?.length === 0} empty={<EmptyState title="No fuel types yet" action={<Button onClick={() => setCreating(true)}>Add fuel type</Button>} />}>
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Code</Th>
                <Th right>Price / litre</Th>
                <Th>Status</Th>
                <Th right>Actions</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.map((f) => (
                <tr key={f.id}>
                  <Td className="font-medium text-slate-900">{f.name}</Td>
                  <Td>{f.code}</Td>
                  <Td right>{rwf(f.currentUnitPrice)}</Td>
                  <Td>
                    <ActiveBadge active={f.isActive} />
                  </Td>
                  <Td right>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setPricing(f)}>
                        Update price
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setToggling(f)}>
                        {f.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </QueryBoundary>
      </Card>
      {creating && <CreateModal onClose={() => setCreating(false)} />}
      {pricing && <PriceModal fuel={pricing} onClose={() => setPricing(null)} />}
      {toggling && (
        <ConfirmDialog
          danger={toggling.isActive}
          title={toggling.isActive ? 'Deactivate fuel type' : 'Activate fuel type'}
          confirmLabel={toggling.isActive ? 'Deactivate' : 'Activate'}
          loading={toggle.m.isPending}
          message={toggling.isActive ? `${toggling.name} will no longer be available for new sales. Existing records are kept.` : `${toggling.name} will be available for sales again.`}
          onCancel={() => setToggling(null)}
          onConfirm={() => toggle.m.mutate(toggling)}
        />
      )}
    </>
  );
}
