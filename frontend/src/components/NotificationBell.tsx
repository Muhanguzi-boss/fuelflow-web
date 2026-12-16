import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { notificationLink, timeAgo } from '../lib/format';
import type { AppNotification, Paged } from '../lib/types';
import { NotificationIcon } from './NotificationIcon';
import { cn } from './ui';

export function useUnreadCount() {
  return useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => api.get<{ data: { count: number } }>('/notifications/unread-count').then((r) => r.data.count),
    refetchInterval: 30_000,
  });
}

export function useNotificationActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const markRead = useMutation({ mutationFn: (id: string) => api.patch(`/notifications/${id}/read`), onSuccess: refresh });
  const markAll = useMutation({ mutationFn: () => api.patch('/notifications/read-all'), onSuccess: refresh });
  return { markRead, markAll };
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const unread = useUnreadCount();
  const { markRead, markAll } = useNotificationActions();

  // The panel refetches each time it is opened so it is always current.
  const list = useQuery({
    queryKey: ['notifications', 'panel'],
    queryFn: () => api.get<Paged<AppNotification>>('/notifications', { pageSize: 6 }),
    enabled: open,
    refetchOnMount: 'always',
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const count = unread.data ?? 0;
  const items = list.data?.data ?? [];

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-label={`Notifications${count ? `, ${count} unread` : ''}`} aria-expanded={open} className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100">
        <Bell className="size-5" />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex min-w-5 items-center justify-center rounded-full bg-orange-700 px-1 text-[11px] font-semibold leading-5 text-white">{count > 99 ? '99+' : count}</span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-[min(24rem,calc(100vw-1.5rem))] rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            <button disabled={!count || markAll.isPending} onClick={() => markAll.mutate()} className="inline-flex items-center gap-1 text-xs font-medium text-orange-700 hover:underline disabled:text-slate-400 disabled:no-underline">
              <CheckCheck className="size-3.5" /> Mark all read
            </button>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {list.isLoading && <p className="p-4 text-sm text-slate-500">Loading…</p>}
            {list.error && <p className="p-4 text-sm text-red-600">Could not load notifications.</p>}
            {!list.isLoading && !list.error && items.length === 0 && <p className="p-6 text-center text-sm text-slate-500">You're all caught up.</p>}
            {items.map((n) => {
              const link = notificationLink(n.relatedEntityType, n.relatedEntityId);
              return (
                <button
                  key={n.id}
                  onClick={() => {
                    if (!n.isRead) markRead.mutate(n.id);
                    setOpen(false);
                    if (link) navigate(link);
                  }}
                  className={cn('flex w-full gap-3 border-b border-slate-50 px-4 py-3 text-left hover:bg-slate-50', !n.isRead && 'bg-orange-50/50')}
                >
                  <NotificationIcon type={n.type} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-slate-900">{n.title}</span>
                      {!n.isRead && <span className="size-2 shrink-0 rounded-full bg-orange-600" aria-label="unread" />}
                    </span>
                    <span className="line-clamp-2 text-xs text-slate-600">{n.message}</span>
                    <span className="mt-0.5 block text-[11px] text-slate-400">{timeAgo(n.createdAt)}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block border-t border-slate-100 px-4 py-2.5 text-center text-sm font-medium text-orange-700 hover:bg-slate-50">
            View all notifications
          </Link>
        </div>
      )}
    </div>
  );
}
