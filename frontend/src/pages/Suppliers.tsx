import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ActiveBadge } from '../components/badges';
import { Field, FormError, inputCls } from '../components/forms';
import { ConfirmDialog, Modal } from '../components/Modal';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { Button, Card, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import type { Supplier } from '../lib/types';
import { useApiMutation } from '../lib/useApiMutation';

const schema = z.object({
  name: z.string().trim().min(2, 'At least 2 characters').max(120),
  contactPerson: z.string().trim().max(120).optional(),
  phone: z.string().trim().min(5, 'Enter a phone number').max(30),
  email: z.string().trim().email('Enter a valid email').or(z.literal('')).optional(),
  address: z.string().trim().max(250).optional(),
});
type FormValues = z.infer<typeof schema>;

function SupplierModal({ supplier, onClose }: { supplier?: Supplier; onClose: () => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: supplier?.name ?? '', contactPerson: supplier?.contactPerson ?? '', phone: supplier?.phone ?? '', email: supplier?.email ?? '', address: supplier?.address ?? '' },
  });
  const { m, error } = useApiMutation((v: FormValues) => (supplier ? api.patch(`/suppliers/${supplier.id}`, v) : api.post('/suppliers', v)), supplier ? 'Supplier updated' : 'Supplier created', onClose);
  return (
    <Modal title={supplier ? 'Edit supplier' : 'New supplier'} onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <FormError message={error} />
        <Field label="Company name" error={errors.name?.message}>
          <input className={inputCls} {...register('name')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Contact person" error={errors.contactPerson?.message}>
            <input className={inputCls} {...register('contactPerson')} />
          </Field>
          <Field label="Phone" error={errors.phone?.message}>
            <input className={inputCls} {...register('phone')} />
          </Field>
        </div>
        <Field label="Email" error={errors.email?.message}>
          <input type="email" className={inputCls} {...register('email')} />
        </Field>
        <Field label="Address" error={errors.address?.message}>
          <input className={inputCls} {...register('address')} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            {supplier ? 'Save' : 'Create'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Suppliers() {
  const [search, setSearch] = useState('');
  const d = useDebounced(search);
  const q = useQuery({ queryKey: ['suppliers', d], queryFn: () => api.get<{ data: Supplier[] }>('/suppliers', { search: d }).then((r) => r.data) });
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const [toggling, setToggling] = useState<Supplier | null>(null);
  const toggle = useApiMutation((s: Supplier) => api.patch(`/suppliers/${s.id}`, { isActive: !s.isActive }), 'Supplier updated', () => setToggling(null));

  return (
    <>
      <PageHeader
        title="Suppliers"
        subtitle="Fuel suppliers you receive deliveries from."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" /> New supplier
          </Button>
        }
      />
      <Card padded={false}>
        <div className="border-b border-slate-100 p-4">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
            <input aria-label="Search suppliers" placeholder="Search by name or contact" className={`${inputCls} pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={q.data?.length === 0} empty={<EmptyState title="No suppliers found" />}>
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Contact</Th>
                <Th>Phone</Th>
                <Th>Email</Th>
                <Th>Status</Th>
                <Th right>Actions</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.map((s) => (
                <tr key={s.id}>
                  <Td className="font-medium text-slate-900">{s.name}</Td>
                  <Td>{s.contactPerson || '—'}</Td>
                  <Td>{s.phone}</Td>
                  <Td>{s.email || '—'}</Td>
                  <Td>
                    <ActiveBadge active={s.isActive} />
                  </Td>
                  <Td right>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setEditing(s)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setToggling(s)}>
                        {s.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </QueryBoundary>
      </Card>
      {editing && <SupplierModal supplier={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {toggling && (
        <ConfirmDialog
          danger={toggling.isActive}
          title={toggling.isActive ? 'Deactivate supplier' : 'Activate supplier'}
          confirmLabel={toggling.isActive ? 'Deactivate' : 'Activate'}
          loading={toggle.m.isPending}
          message={toggling.isActive ? `New deliveries can no longer be recorded for ${toggling.name}. Past deliveries are kept.` : `${toggling.name} can receive new deliveries again.`}
          onCancel={() => setToggling(null)}
          onConfirm={() => toggle.m.mutate(toggling)}
        />
      )}
    </>
  );
}
