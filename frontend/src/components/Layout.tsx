import {
  Bell,
  CalendarClock,
  ChevronsLeft,
  ChevronsRight,
  ClipboardList,
  Droplets,
  Flame,
  Fuel,
  Gauge,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  ShoppingCart,
  Truck,
  UserCog,
  Warehouse,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import type { Role } from '../lib/types';
import { RoleBadge } from './badges';
import { NotificationBell, useUnreadCount } from './NotificationBell';
import { cn } from './ui';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
  end?: boolean;
}
const ALL: Role[] = ['OWNER', 'MANAGER', 'ATTENDANT'];
const MGR: Role[] = ['OWNER', 'MANAGER'];

const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, roles: ALL, end: true },
  { to: '/sales/new', label: 'New sale', icon: ShoppingCart, roles: ['ATTENDANT'] },
  { to: '/sales', label: 'Sales', icon: Receipt, roles: ALL, end: true },
  { to: '/shifts', label: 'Shifts', icon: CalendarClock, roles: ALL },
  { to: '/inventory', label: 'Inventory', icon: Warehouse, roles: MGR },
  { to: '/deliveries', label: 'Deliveries', icon: Truck, roles: MGR },
  { to: '/suppliers', label: 'Suppliers', icon: ClipboardList, roles: MGR },
  { to: '/fuel-types', label: 'Fuel types', icon: Droplets, roles: MGR },
  { to: '/pumps', label: 'Pumps', icon: Fuel, roles: MGR },
  { to: '/reports', label: 'Reports', icon: Gauge, roles: MGR },
  { to: '/staff', label: 'Staff', icon: UserCog, roles: ['OWNER'] },
  { to: '/notifications', label: 'Notifications', icon: Bell, roles: ALL },
];

export function Layout() {
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('ff.sidebar') === '1');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const unread = useUnreadCount();

  useEffect(() => setMobileOpen(false), [location.pathname]);
  useEffect(() => localStorage.setItem('ff.sidebar', collapsed ? '1' : '0'), [collapsed]);
  useEffect(() => {
    if (!menuOpen) return;
    const h = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenuOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [menuOpen]);

  if (!user) return null;
  const items = NAV.filter((n) => n.roles.includes(user.role)).map((n) =>
    n.to === '/sales' && user.role === 'ATTENDANT' ? { ...n, label: 'My sales' } : n.to === '/shifts' && user.role === 'ATTENDANT' ? { ...n, label: 'My shifts' } : n,
  );

  const sidebar = (compact: boolean) => (
    <div className="flex h-full flex-col bg-slate-900 text-slate-200">
      <div className={cn('flex h-16 items-center gap-2 border-b border-white/10 px-4', compact && 'justify-center px-2')}>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-orange-700 text-white">
          <Flame className="size-5" />
        </span>
        {!compact && <span className="text-lg font-semibold tracking-tight text-white">FuelFlow</span>}
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Main">
        {items.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            title={compact ? label : undefined}
            className={({ isActive }) =>
              cn('flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors', compact && 'justify-center px-2', isActive ? 'bg-orange-700 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white')
            }
          >
            <Icon className="size-5 shrink-0" />
            {!compact && <span className="flex-1">{label}</span>}
            {!compact && to === '/notifications' && !!unread.data && <span className="rounded-full bg-white/20 px-2 text-xs">{unread.data}</span>}
          </NavLink>
        ))}
      </nav>
    </div>
  );

  return (
    <div className="min-h-screen">
      <aside className={cn('no-print fixed inset-y-0 left-0 z-30 hidden transition-[width] lg:block', collapsed ? 'w-[4.5rem]' : 'w-64')}>{sidebar(collapsed)}</aside>

      {mobileOpen && (
        <div className="no-print fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64 shadow-xl">
            {sidebar(false)}
            <button onClick={() => setMobileOpen(false)} aria-label="Close menu" className="absolute right-2 top-4 rounded p-1 text-slate-300 hover:bg-white/10">
              <X className="size-5" />
            </button>
          </div>
        </div>
      )}

      <div className={cn('transition-[padding]', collapsed ? 'lg:pl-[4.5rem]' : 'lg:pl-64')}>
        <header className="no-print sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-slate-200 bg-white/90 px-3 backdrop-blur sm:px-6">
          <button onClick={() => setMobileOpen(true)} aria-label="Open menu" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden">
            <Menu className="size-5" />
          </button>
          <button onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} className="hidden rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:block">
            {collapsed ? <ChevronsRight className="size-5" /> : <ChevronsLeft className="size-5" />}
          </button>
          <div className="flex-1" />
          <NotificationBell />
          <div className="relative" ref={menuRef}>
            <button onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-slate-100">
              <span className="flex size-8 items-center justify-center rounded-full bg-slate-800 text-sm font-semibold text-white">{user.fullName.charAt(0).toUpperCase()}</span>
              <span className="hidden text-left sm:block">
                <span className="block text-sm font-medium leading-4 text-slate-900">{user.fullName}</span>
                <span className="text-xs text-slate-500">{user.role.charAt(0) + user.role.slice(1).toLowerCase()}</span>
              </span>
            </button>
            {menuOpen && (
              <div className="absolute right-0 z-40 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                <div className="px-3 py-2">
                  <p className="text-sm font-semibold text-slate-900">{user.fullName}</p>
                  <p className="truncate text-xs text-slate-500">{user.email}</p>
                  <div className="mt-2">
                    <RoleBadge role={user.role} />
                  </div>
                </div>
                <button onClick={() => void logout()} className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100">
                  <LogOut className="size-4" /> Sign out
                </button>
              </div>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-7xl p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
