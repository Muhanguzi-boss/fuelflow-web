import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ShiftBadge } from '../components/badges';
import { FormError, inputCls } from '../components/forms';
import { ConfirmDialog } from '../components/Modal';
import { EndShiftModal, StartShiftModal } from '../components/ShiftModals';
import { EmptyState, QueryBoundary } from '../components/states';
import { Table, Td, Th } from '../components/Table';
import { useToast } from '../components/Toast';
import { Button, Card, PageHeader } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { dateTime, litres, number, paymentLabel, rwf } from '../lib/format';
import type { ShiftDetail as Detail } from '../lib/types';

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium text-slate-900">{value}</dd>
    </div>
  );
}

export default function ShiftDetail() {
  const { id } = useParams();
  const { hasRole } = useAuth();
  const isMgr = hasRole('OWNER', 'MANAGER');
  const toast = useToast();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);

  const q = useQuery({ queryKey: ['shifts', 'detail', id], queryFn: () => api.get<{ data: Detail }>(`/shifts/${id}`).then((r) => r.data) });
  const s = q.data;

  const reconcile = useMutation({
    mutationFn: () => api.post(`/shifts/${id}/reconcile`, { note: note.trim() || undefined }),
    onSuccess: () => {
      toast.success('Shift reconciled');
      setConfirm(false);
      void qc.invalidateQueries();
    },
    onError: (e) => {
      setConfirm(false);
      setError(errorMessage(e));
    },
  });

  const discrepancy = s?.litresDiscrepancy ? Number(s.litresDiscrepancy) : 0;

  return (
    <>
      <Link to="/shifts" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="size-4" /> Shifts
      </Link>
      <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        {s && (
          <>
            <PageHeader
              title={`Shift – ${s.attendant.fullName}`}
              subtitle={`${dateTime(s.scheduledStartAt)} → ${dateTime(s.scheduledEndAt)}`}
              actions={
                <>
                  <ShiftBadge status={s.status} />
                  {!isMgr && s.status === 'SCHEDULED' && <Button onClick={() => setStarting(true)}>Start shift</Button>}
                  {!isMgr && s.status === 'ACTIVE' && (
                    <>
                      <Link to="/sales/new">
                        <Button variant="secondary">Record sale</Button>
                      </Link>
                      <Button onClick={() => setEnding(true)}>End shift</Button>
                    </>
                  )}
                </>
              }
            />

            <div className="space-y-6">
              <Card title="Summary">
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Item label="Attendant" value={s.attendant.fullName} />
                  <Item label="Assigned by" value={s.assignedBy.fullName} />
                  <Item label="Started" value={dateTime(s.startedAt)} />
                  <Item label="Ended" value={dateTime(s.endedAt)} />
                  <Item label="Opening meter" value={s.openingMeterReading ? litres(s.openingMeterReading) : '—'} />
                  <Item label="Closing meter" value={s.closingMeterReading ? litres(s.closingMeterReading) : '—'} />
                  <Item label="Litres sold" value={litres(s.totalLitresSold)} />
                  <Item label="Recorded revenue" value={rwf(s.totalSalesAmount)} />
                </dl>
                {s.meterLitres && (
                  <div className={`mt-5 flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${discrepancy === 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
                    {discrepancy === 0 ? <CheckCircle2 className="mt-0.5 size-4" /> : <AlertTriangle className="mt-0.5 size-4" />}
                    <span>
                      Meters show <strong>{litres(s.meterLitres)}</strong> dispensed; sales record <strong>{litres(s.totalLitresSold)}</strong>.{' '}
                      {discrepancy === 0 ? 'No discrepancy.' : `Discrepancy: ${number(discrepancy)} L ${discrepancy > 0 ? '(dispensed but not recorded)' : '(recorded but not dispensed)'}.`}
                    </span>
                  </div>
                )}
              </Card>

              <div className="grid gap-6 md:grid-cols-2">
                <Card title="By fuel type" padded={false}>
                  {s.breakdown.byFuelType.length === 0 ? (
                    <EmptyState title="No sales" />
                  ) : (
                    <Table className="min-w-0">
                      <thead>
                        <tr>
                          <Th>Fuel</Th>
                          <Th right>Sales</Th>
                          <Th right>Litres</Th>
                          <Th right>Amount</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.breakdown.byFuelType.map((r) => (
                          <tr key={r.fuelType}>
                            <Td>{r.fuelType}</Td>
                            <Td right>{r.count}</Td>
                            <Td right>{number(r.litres)}</Td>
                            <Td right>{rwf(r.amount)}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Card>
                <Card title="By payment method" padded={false}>
                  {s.breakdown.byPaymentMethod.length === 0 ? (
                    <EmptyState title="No sales" />
                  ) : (
                    <Table className="min-w-0">
                      <thead>
                        <tr>
                          <Th>Method</Th>
                          <Th right>Sales</Th>
                          <Th right>Amount</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.breakdown.byPaymentMethod.map((r) => (
                          <tr key={r.paymentMethod}>
                            <Td>{paymentLabel[r.paymentMethod]}</Td>
                            <Td right>{r.count}</Td>
                            <Td right>{rwf(r.amount)}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Card>
              </div>

              <Card title={`Sales (${s.sales.length})`} padded={false}>
                {s.sales.length === 0 ? (
                  <EmptyState title="No sales recorded in this shift" />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>Reference</Th>
                        <Th>Time</Th>
                        <Th>Fuel / pump</Th>
                        <Th right>Litres</Th>
                        <Th right>Total</Th>
                        <Th>Payment</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.sales.map((x) => (
                        <tr key={x.id}>
                          <Td>
                            <Link to={`/sales/${x.id}`} className="font-medium text-orange-700 hover:underline">
                              {x.saleReference}
                            </Link>
                          </Td>
                          <Td>{dateTime(x.soldAt)}</Td>
                          <Td>
                            {x.fuelType.name} · P{x.pump.pumpNumber}
                          </Td>
                          <Td right>{number(x.quantityLitres)}</Td>
                          <Td right>{rwf(x.totalAmount)}</Td>
                          <Td>{paymentLabel[x.paymentMethod]}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </Card>

              {s.reconciliation && (
                <Card title="Reconciliation">
                  <dl className="grid gap-4 sm:grid-cols-3">
                    <Item label="Reconciled by" value={s.reconciliation.reconciledBy.fullName} />
                    <Item label="Reconciled at" value={dateTime(s.reconciliation.reconciledAt)} />
                    <Item label="Discrepancy" value={litres(s.reconciliation.litresDiscrepancy)} />
                  </dl>
                  <p className="mt-4 text-sm text-slate-700">{s.reconciliation.reconciliationNote || <span className="text-slate-400">No note.</span>}</p>
                </Card>
              )}

              {isMgr && s.status === 'CLOSED' && (
                <Card title="Reconcile this shift">
                  <div className="space-y-3">
                    <FormError message={error} />
                    <label className="block">
                      <span className="mb-1 block text-sm font-medium text-slate-700">
                        Reconciliation note {discrepancy !== 0 && <span className="text-red-600">(required – meters differ from sales)</span>}
                      </span>
                      <textarea rows={3} maxLength={1000} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Cash counted and matches recorded sales." />
                    </label>
                    <Button
                      onClick={() => {
                        setError(null);
                        if (discrepancy !== 0 && !note.trim()) return setError('Please explain the discrepancy before reconciling.');
                        setConfirm(true);
                      }}
                    >
                      Confirm reconciliation
                    </Button>
                  </div>
                </Card>
              )}
            </div>

            {confirm && (
              <ConfirmDialog
                title="Reconcile shift"
                confirmLabel="Reconcile"
                loading={reconcile.isPending}
                message="Once reconciled, the shift is final and cannot be reopened. Continue?"
                onCancel={() => setConfirm(false)}
                onConfirm={() => reconcile.mutate()}
              />
            )}
            {starting && <StartShiftModal shift={s} onClose={() => setStarting(false)} />}
            {ending && <EndShiftModal shift={s} onClose={() => setEnding(false)} />}
          </>
        )}
      </QueryBoundary>
    </>
  );
}
