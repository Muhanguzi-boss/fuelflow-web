import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ShiftBadge } from '../components/badges';
import { DateRange } from '../components/DateRange';
import { inputCls } from '../components/forms';
import { ConfirmDialog } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { AssignShiftModal, EndShiftModal, StartShiftModal } from '../components/ShiftModals';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { useToast } from '../components/Toast';
import { Button, Card, PageHeader } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { dateTime, litres, rwf, shiftStatusLabel } from '../lib/format';
import type { Paged, Shift, ShiftStatus, StaffLite } from '../lib/types';

export default function Shifts() {
  const { hasRole } = useAuth();
  const isMgr = hasRole('OWNER', 'MANAGER');
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ status: '', attendantId: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [assign, setAssign] = useState(false);
  const [starting, setStarting] = useState<Shift | null>(null);
  const [ending, setEnding] = useState<Shift | null>(null);
  const [cancelling, setCancelling] = useState<Shift | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF((s) => ({ ...s, [k]: e.target.value }));
    setPage(1);
  };

  const q = useQuery({ queryKey: ['shifts', f, page], queryFn: () => api.get<Paged<Shift>>('/shifts', { ...f, page, pageSize: 15 }), placeholderData: keepPreviousData });
  const staff = useQuery({ queryKey: ['staff', 'lite'], enabled: isMgr, queryFn: () => api.get<{ data: StaffLite[] }>('/staff', { role: 'ATTENDANT' }).then((r) => r.data) });

  const cancel = useMutation({
    mutationFn: (id: string) => api.post(`/shifts/${id}/cancel`),
    onSuccess: () => {
      toast.success('Shift cancelled');
      void qc.invalidateQueries({ queryKey: ['shifts'] });
      setCancelling(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setCancelling(null);
    },
  });

  return (
    <>
      <PageHeader
        title={isMgr ? 'Shifts' : 'My shifts'}
        subtitle={isMgr ? 'Assign attendants, follow active shifts and reconcile closed ones.' : 'Start your assigned shift, record sales and close it when you finish.'}
        actions={
          isMgr && (
            <Button onClick={() => setAssign(true)}>
              <Plus className="size-4" /> Assign shift
            </Button>
          )
        }
      />
      <Card padded={false}>
        <div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <select aria-label="Status" className={inputCls} value={f.status} onChange={set('status')}>
            <option value="">All statuses</option>
            {(Object.keys(shiftStatusLabel) as ShiftStatus[]).map((s) => (
              <option key={s} value={s}>
                {shiftStatusLabel[s]}
              </option>
            ))}
          </select>
          {isMgr && (
            <select aria-label="Attendant" className={inputCls} value={f.attendantId} onChange={set('attendantId')}>
              <option value="">All attendants</option>
              {staff.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName}
                </option>
              ))}
            </select>
          )}
          <DateRange className="sm:col-span-2 lg:col-span-full" label="Shift date (scheduled start)" from={f.from} to={f.to} onChange={(d) => { setF((s) => ({ ...s, ...d })); setPage(1); }} />
        </div>
        <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={q.data?.data.length === 0} empty={<EmptyState title="No shifts found" message={isMgr ? 'Assign a shift to get started.' : 'You have no shifts matching these filters.'} />}>
          <Table>
            <thead>
              <tr>
                {isMgr && <Th>Attendant</Th>}
                <Th>Scheduled</Th>
                <Th>Status</Th>
                <Th right>Litres</Th>
                <Th right>Sales</Th>
                <Th right>Actions</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.data.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  {isMgr && <Td>{s.attendant.fullName}</Td>}
                  <Td>
                    {dateTime(s.scheduledStartAt)} <span className="text-slate-400">→</span> {dateTime(s.scheduledEndAt)}
                  </Td>
                  <Td>
                    <ShiftBadge status={s.status} />
                  </Td>
                  <Td right>{litres(s.totalLitresSold)}</Td>
                  <Td right>{rwf(s.totalSalesAmount)}</Td>
                  <Td right>
                    <div className="flex justify-end gap-2">
                      {!isMgr && s.status === 'SCHEDULED' && (
                        <Button size="sm" onClick={() => setStarting(s)}>
                          Start
                        </Button>
                      )}
                      {!isMgr && s.status === 'ACTIVE' && (
                        <>
                          <Link to="/sales/new">
                            <Button size="sm" variant="secondary">
                              Sell
                            </Button>
                          </Link>
                          <Button size="sm" onClick={() => setEnding(s)}>
                            End
                          </Button>
                        </>
                      )}
                      {isMgr && s.status === 'SCHEDULED' && (
                        <Button size="sm" variant="secondary" onClick={() => setCancelling(s)}>
                          Cancel
                        </Button>
                      )}
                      <Link to={`/shifts/${s.id}`}>
                        <Button size="sm" variant={isMgr && s.status === 'CLOSED' ? 'primary' : 'ghost'}>
                          {isMgr && s.status === 'CLOSED' ? 'Reconcile' : 'View'}
                        </Button>
                      </Link>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {q.data && <Pagination meta={q.data.meta} onPage={setPage} />}
        </QueryBoundary>
      </Card>

      {assign && <AssignShiftModal onClose={() => setAssign(false)} />}
      {starting && <StartShiftModal shift={starting} onClose={() => setStarting(null)} />}
      {ending && <EndShiftModal shift={ending} onClose={() => setEnding(null)} />}
      {cancelling && (
        <ConfirmDialog
          danger
          title="Cancel shift"
          confirmLabel="Cancel shift"
          loading={cancel.isPending}
          message={`Cancel ${cancelling.attendant.fullName}'s shift on ${dateTime(cancelling.scheduledStartAt)}? This cannot be undone.`}
          onCancel={() => setCancelling(null)}
          onConfirm={() => cancel.mutate(cancelling.id)}
        />
      )}
    </>
  );
}
