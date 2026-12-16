import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useAuth } from '../auth/AuthContext';
import { ActiveBadge, RoleBadge } from '../components/badges';
import { Field, FormError, inputCls } from '../components/forms';
import { ConfirmDialog, Modal } from '../components/Modal';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { Button, Card, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { dateOnly } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import type { Role, User } from '../lib/types';
import { useApiMutation } from '../lib/useApiMutation';

const password = z
  .string()
  .min(8, 'At least 8 characters')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Use letters and digits');
const base = z.object({
  fullName: z.string().trim().min(2, 'At least 2 characters').max(100),
  username: z.string().trim().min(3, 'At least 3 characters').max(40).regex(/^[A-Za-z0-9._-]+$/, 'Letters, digits, . _ - only'),
  email: z.string().trim().email('Enter a valid email'),
  role: z.enum(['OWNER', 'MANAGER', 'ATTENDANT']),
});
const createSchema = base.extend({ password });
const editSchema = base.extend({ password: z.union([password, z.literal('')]).optional() });
type CreateValues = z.infer<typeof createSchema>;
type EditValues = z.infer<typeof editSchema>;

const roles: Role[] = ['OWNER', 'MANAGER', 'ATTENDANT'];

function StaffModal({ member, onClose }: { member?: User; onClose: () => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CreateValues | EditValues>({
    resolver: zodResolver(member ? editSchema : createSchema),
    defaultValues: member ? { fullName: member.fullName, username: member.username, email: member.email, role: member.role, password: '' } : { role: 'ATTENDANT' },
  });
  const { m, error } = useApiMutation(
    (v: CreateValues | EditValues) => {
      const body = { ...v, password: v.password || undefined };
      return member ? api.patch(`/staff/${member.id}`, body) : api.post('/staff', body);
    },
    member ? 'Staff member updated' : 'Staff member created',
    onClose,
  );
  return (
    <Modal title={member ? `Edit ${member.fullName}` : 'New staff member'} onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <FormError message={error} />
        <Field label="Full name" error={errors.fullName?.message}>
          <input className={inputCls} {...register('fullName')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" error={errors.username?.message}>
            <input className={inputCls} autoComplete="off" {...register('username')} />
          </Field>
          <Field label="Role" error={errors.role?.message}>
            <select className={inputCls} {...register('role')}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {r.charAt(0) + r.slice(1).toLowerCase()}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Email" error={errors.email?.message}>
          <input type="email" className={inputCls} {...register('email')} />
        </Field>
        <Field label={member ? 'New password (leave blank to keep)' : 'Password'} error={errors.password?.message} hint="At least 8 characters with letters and digits. Changing it signs the user out.">
          <input type="password" className={inputCls} autoComplete="new-password" {...register('password')} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            {member ? 'Save' : 'Create account'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Staff() {
  const { user: me } = useAuth();
  const [search, setSearch] = useState('');
  const d = useDebounced(search);
  const [role, setRole] = useState('');
  const [active, setActive] = useState('');
  const q = useQuery({ queryKey: ['staff', d, role, active], queryFn: () => api.get<{ data: User[] }>('/staff', { search: d, role, active }).then((r) => r.data) });
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [toggling, setToggling] = useState<User | null>(null);
  const toggle = useApiMutation((u: User) => api.patch(`/staff/${u.id}`, { isActive: !u.isActive }), 'Account updated', () => setToggling(null));

  return (
    <>
      <PageHeader
        title="Staff"
        subtitle="Create accounts, assign roles and activate or deactivate access."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" /> New staff member
          </Button>
        }
      />
      <Card padded={false}>
        <div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
            <input aria-label="Search staff" placeholder="Name, username or email" className={`${inputCls} pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select aria-label="Role" className={inputCls} value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">All roles</option>
            {roles.map((r) => (
              <option key={r} value={r}>
                {r.charAt(0) + r.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
          <select aria-label="Status" className={inputCls} value={active} onChange={(e) => setActive(e.target.value)}>
            <option value="">Active & inactive</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </div>
        <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={q.data?.length === 0} empty={<EmptyState title="No staff found" />}>
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Username</Th>
                <Th>Email</Th>
                <Th>Role</Th>
                <Th>Status</Th>
                <Th>Created</Th>
                <Th right>Actions</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.map((u) => (
                <tr key={u.id}>
                  <Td className="font-medium text-slate-900">
                    {u.fullName} {u.id === me?.id && <span className="text-xs text-slate-400">(you)</span>}
                  </Td>
                  <Td>{u.username}</Td>
                  <Td>{u.email}</Td>
                  <Td>
                    <RoleBadge role={u.role} />
                  </Td>
                  <Td>
                    <ActiveBadge active={u.isActive} />
                  </Td>
                  <Td>{dateOnly(u.createdAt)}</Td>
                  <Td right>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setEditing(u)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setToggling(u)}>
                        {u.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </QueryBoundary>
      </Card>
      {editing && <StaffModal member={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {toggling && (
        <ConfirmDialog
          danger={toggling.isActive}
          title={toggling.isActive ? 'Deactivate account' : 'Activate account'}
          confirmLabel={toggling.isActive ? 'Deactivate' : 'Activate'}
          loading={toggle.m.isPending}
          message={
            toggling.isActive
              ? `${toggling.fullName} will be signed out and unable to log in or start shifts. Their historical records are kept.${toggling.id === me?.id ? ' This is your own account.' : ''}`
              : `${toggling.fullName} will be able to log in again.`
          }
          onCancel={() => setToggling(null)}
          onConfirm={() => toggle.m.mutate(toggling)}
        />
      )}
    </>
  );
}
