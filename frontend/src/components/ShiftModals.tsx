import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api, errorMessage } from '../lib/api';
import { toLocalInput } from '../lib/format';
import type { Shift, StaffLite } from '../lib/types';
import { Field, FormError, inputCls, zNonNegative } from './forms';
import { Modal } from './Modal';
import { useToast } from './Toast';
import { Button } from './ui';

function useShiftMutation<T>(fn: (v: T) => Promise<unknown>, success: string, onDone: () => void) {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: fn,
    onSuccess: () => {
      toast.success(success);
      void qc.invalidateQueries();
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return { m, error };
}

export function AssignShiftModal({ onClose }: { onClose: () => void }) {
  const staff = useQuery({ queryKey: ['staff', 'attendants'], queryFn: () => api.get<{ data: StaffLite[] }>('/staff', { role: 'ATTENDANT', active: 'true' }).then((r) => r.data) });
  const start = new Date();
  start.setMinutes(0, 0, 0);
  const schema = z
    .object({ attendantId: z.string().min(1, 'Select an attendant'), start: z.string().min(1, 'Required'), end: z.string().min(1, 'Required') })
    .refine((v) => new Date(v.end) > new Date(v.start), { path: ['end'], message: 'End must be after start' });
  type V = z.infer<typeof schema>;
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<V>({ resolver: zodResolver(schema), defaultValues: { attendantId: '', start: toLocalInput(start), end: toLocalInput(new Date(start.getTime() + 8 * 3_600_000)) } });
  const { m, error } = useShiftMutation(
    (v: V) => api.post('/shifts', { attendantId: v.attendantId, scheduledStartAt: new Date(v.start).toISOString(), scheduledEndAt: new Date(v.end).toISOString() }),
    'Shift assigned',
    onClose,
  );
  return (
    <Modal title="Assign shift" onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <FormError message={error} />
        <Field label="Attendant" error={errors.attendantId?.message}>
          <select className={inputCls} {...register('attendantId')}>
            <option value="">Select…</option>
            {staff.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts" error={errors.start?.message}>
            <input type="datetime-local" className={inputCls} {...register('start')} />
          </Field>
          <Field label="Ends" error={errors.end?.message}>
            <input type="datetime-local" className={inputCls} {...register('end')} />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Assign
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const meterSchema = z.object({ reading: zNonNegative('Meter reading') });
type MeterValues = z.infer<typeof meterSchema>;

export function StartShiftModal({ shift, onClose }: { shift: Shift; onClose: () => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<MeterValues>({ resolver: zodResolver(meterSchema) });
  const { m, error } = useShiftMutation((v: MeterValues) => api.post(`/shifts/${shift.id}/start`, { openingMeterReading: v.reading }), 'Shift started', onClose);
  return (
    <Modal title="Start shift" onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <FormError message={error} />
        <Field label="Opening meter reading (litres, pump totaliser)" error={errors.reading?.message} hint="Total of all pump meter readings at the start of your shift.">
          <input inputMode="decimal" className={inputCls} autoFocus {...register('reading')} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Start shift
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function EndShiftModal({ shift, onClose }: { shift: Shift; onClose: () => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<MeterValues>({ resolver: zodResolver(meterSchema) });
  const { m, error } = useShiftMutation((v: MeterValues) => api.post(`/shifts/${shift.id}/end`, { closingMeterReading: v.reading }), 'Shift ended', onClose);
  return (
    <Modal title="End shift" onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <FormError message={error} />
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Once the shift is closed you cannot record more sales. A manager will then reconcile it.</p>
        <Field
          label="Closing meter reading (litres)"
          error={errors.reading?.message}
          hint={shift.openingMeterReading ? `Opening reading was ${shift.openingMeterReading}. Closing cannot be lower.` : undefined}
        >
          <input inputMode="decimal" className={inputCls} autoFocus {...register('reading')} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            End shift
          </Button>
        </div>
      </form>
    </Modal>
  );
}
