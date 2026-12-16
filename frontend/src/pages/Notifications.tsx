import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CheckCheck } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { inputCls } from '../components/forms';
import { useNotificationActions } from '../components/NotificationBell';
import { NotificationIcon } from '../components/NotificationIcon';
import { Pagination } from '../components/Pagination';
import { EmptyState, QueryBoundary } from '../components/states';
import { Button, Card, cn, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, notificationLink, notificationTypeLabel } from '../lib/format';
import type { AppNotification, NotificationType, Paged } from '../lib/types';

export default function Notifications() {
  const navigate = useNavigate();
  const [read, setRead] = useState<'all' | 'unread' | 'read'>('all');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const { markRead, markAll } = useNotificationActions();

  const q = useQuery({
    queryKey: ['notifications', 'list', read, type, page],
    queryFn: () => api.get<Paged<AppNotification>>('/notifications', { read, type, page, pageSize: 15 }),
    placeholderData: keepPreviousData,
    refetchOnMount: 'always',
    refetchInterval: 30_000,
  });

  return (
    <>
      <PageHeader
        title="Notifications"
        subtitle="Alerts about stock, deliveries, shifts and sales."
        actions={
          <Button variant="secondary" loading={markAll.isPending} onClick={() => markAll.mutate()}>
            <CheckCheck className="size-4" /> Mark all as read
          </Button>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap gap-3 border-b border-slate-100 p-4">
          <div className="inline-flex rounded-lg border border-slate-300 p-0.5" role="group" aria-label="Read status">
            {(['all', 'unread', 'read'] as const).map((r) => (
              <button
                key={r}
                aria-pressed={read === r}
                onClick={() => {
                  setRead(r);
                  setPage(1);
                }}
                className={cn('rounded-md px-3 py-1 text-sm font-medium capitalize', read === r ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100')}
              >
                {r}
              </button>
            ))}
          </div>
          <select
            aria-label="Type"
            className={`${inputCls} max-w-52`}
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All types</option>
            {(Object.keys(notificationTypeLabel) as NotificationType[]).map((t) => (
              <option key={t} value={t}>
                {notificationTypeLabel[t]}
              </option>
            ))}
          </select>
        </div>
        <QueryBoundary isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} isEmpty={q.data?.data.length === 0} empty={<EmptyState title={read === 'unread' ? "You're all caught up" : 'No notifications'} message="New alerts will appear here." />}>
          <ul>
            {q.data?.data.map((n) => {
              const link = notificationLink(n.relatedEntityType, n.relatedEntityId);
              return (
                <li key={n.id} className={cn('flex gap-3 border-b border-slate-100 px-5 py-4', !n.isRead && 'bg-orange-50/50')}>
                  <NotificationIcon type={n.type} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={cn('text-sm', n.isRead ? 'text-slate-800' : 'font-semibold text-slate-900')}>{n.title}</p>
                      {!n.isRead && <span className="rounded-full bg-orange-700 px-2 text-[11px] font-medium text-white">New</span>}
                    </div>
                    <p className="mt-0.5 text-sm text-slate-600">{n.message}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      {notificationTypeLabel[n.type]} · {dateTime(n.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-start">
                    {link && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          if (!n.isRead) markRead.mutate(n.id);
                          navigate(link);
                        }}
                      >
                        Open
                      </Button>
                    )}
                    {!n.isRead && (
                      <Button size="sm" variant="ghost" onClick={() => markRead.mutate(n.id)} disabled={markRead.isPending}>
                        Mark read
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {q.data && <Pagination meta={q.data.meta} onPage={setPage} />}
        </QueryBoundary>
      </Card>
    </>
  );
}
