import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Upload,
  FileText,
  ShieldCheck,
  BarChart3,
  TrendingUp,
  Wallet,
  AlertTriangle,
  MessageSquare,
  FlaskConical,
  Building2,
  Bell,
  Settings,
  HelpCircle,
  LogOut,
  Search,
  Sun,
  Moon,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  Zap,
} from 'lucide-react';
import { useAppStore, type DatePreset } from '@/src/stores/appStore';
import { authService, orgService } from '@/src/services';
import { cn, formatDateDDMMMYYYY } from '@/src/utils/format';

interface NavGroup {
  label: string;
  items: Array<{ to: string; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Main',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/upload', label: 'Upload Bills', icon: Upload },
      { to: '/bills', label: 'Bill History', icon: FileText },
      { to: '/quality-check', label: 'Quality Check', icon: ShieldCheck },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { to: '/analytics', label: 'Energy Analytics', icon: BarChart3 },
      { to: '/forecast', label: 'Consumption Forecast', icon: TrendingUp },
      { to: '/budget', label: 'Budget Planner', icon: Wallet },
      { to: '/anomalies', label: 'Anomaly Detection', icon: AlertTriangle },
      { to: '/assistant', label: 'AI Assistant', icon: MessageSquare },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/evaluation', label: 'Model Evaluation', icon: FlaskConical },
      { to: '/branches', label: 'Branch Management', icon: Building2 },
      { to: '/notifications', label: 'Notifications', icon: Bell },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/upload': 'Upload Bills',
  '/bills': 'Bill History',
  '/quality-check': 'Quality Check',
  '/analytics': 'Energy Analytics',
  '/forecast': 'Consumption Forecast',
  '/budget': 'Budget Planner',
  '/anomalies': 'Anomaly Detection',
  '/assistant': 'AI Assistant',
  '/evaluation': 'Model Evaluation',
  '/branches': 'Branch Management',
  '/notifications': 'Notifications',
  '/settings': 'Settings',
  '/docs': 'Architecture & Docs',
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    user,
    businessId,
    branchId,
    datePreset,
    globalSearch,
    theme,
    sidebarCollapsed,
    mobileMenuOpen,
    setBusinessId,
    setBranchId,
    setDatePreset,
    setGlobalSearch,
    toggleTheme,
    toggleSidebar,
    setMobileMenuOpen,
    clearAuth,
  } = useAppStore();

  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [notifOpen, setNotifOpen] = useState(false);

  const { data: businesses = [] } = useQuery({
    queryKey: ['businesses'],
    queryFn: orgService.getBusinesses,
  });

  const activeBusiness = businesses.find((b) => b.id === businessId) || businesses[0];

  const { data: branches = [] } = useQuery({
    queryKey: ['branches', businessId],
    queryFn: () => orgService.getBranches(businessId),
    enabled: Boolean(businessId),
  });

  const { data: notifData } = useQuery({
    queryKey: ['notifications', businessId],
    queryFn: () => orgService.getNotifications(businessId),
    enabled: Boolean(businessId),
    refetchInterval: 60000,
  });

  const pageTitle =
    ROUTE_TITLES[location.pathname] ||
    (location.pathname.startsWith('/bills/') ? 'Bill Review' : 'WattWise AI');

  const handleLogout = async () => {
    try {
      await authService.logout();
    } catch {
      // ignore
    }
    qc.clear();
    clearAuth();
    navigate('/login');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (globalSearch.trim()) navigate('/bills');
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0B1628] text-slate-200 dark:bg-[#060D18]">
      {/* Brand header */}
      <div className="flex h-16 items-center justify-between border-b border-white/[0.08] px-4">
        <NavLink to="/dashboard" className="flex items-center gap-2.5 overflow-hidden" onClick={() => setMobileMenuOpen(false)}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#059669]/20 ring-1 ring-[#10B981]/40 text-[#10B981]">
            <Zap className="h-4 w-4" />
          </div>
          {!sidebarCollapsed && (
            <span className="truncate text-[15px] font-bold tracking-tight text-white whitespace-nowrap">
              WattWise AI
            </span>
          )}
        </NavLink>
        <button
          onClick={toggleSidebar}
          aria-label="Toggle sidebar"
          className="hidden rounded-md p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white lg:inline-flex cursor-pointer"
        >
          {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
        <button
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation"
          className="rounded-md p-1 text-slate-400 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Compact Workspace Switcher inside dark sidebar */}
      {!sidebarCollapsed && (
        <div className="px-3 pt-4 pb-1">
          <label className="mb-1.5 block px-1 text-[11px] font-medium text-slate-400">
            Active Workspace
          </label>
          <select
            aria-label="Active workspace"
            value={businessId}
            onChange={(e) => setBusinessId(e.target.value)}
            className="w-full truncate rounded-lg border border-white/10 bg-[#122036] px-2.5 py-2 text-xs font-medium text-white focus:border-[#10B981] focus:outline-none cursor-pointer"
          >
            {businesses.map((b) => (
              <option key={b.id} value={b.id} className="bg-[#0B1628] text-white">
                {b.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Nav links */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            {!sidebarCollapsed && (
              <p className="mb-1.5 px-2.5 text-[11px] font-medium text-slate-500">
                {group.label}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isNotif = item.to === '/notifications';
                const unread = notifData?.unread_count ?? 0;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      onClick={() => setMobileMenuOpen(false)}
                      title={sidebarCollapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors whitespace-nowrap',
                          isActive
                            ? 'bg-[#1A2B45] text-white ring-1 ring-white/10'
                            : 'text-[#94A3B8] hover:bg-white/[0.06] hover:text-white'
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon className={cn('h-4 w-4 shrink-0', isActive ? 'text-[#10B981]' : 'text-slate-400')} />
                            {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                          </span>
                          {!sidebarCollapsed && isNotif && unread > 0 && (
                            <span className="text-[11px] font-semibold tabular-nums text-[#FBBF24]">
                              {unread}
                            </span>
                          )}
                        </>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Bottom user & help */}
      <div className="border-t border-white/[0.08] p-3 space-y-1.5">
        <NavLink
          to="/docs"
          onClick={() => setMobileMenuOpen(false)}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors whitespace-nowrap',
              isActive
                ? 'bg-[#1A2B45] text-white ring-1 ring-white/10'
                : 'text-[#94A3B8] hover:bg-white/[0.06] hover:text-white'
            )
          }
        >
          <HelpCircle className="h-4 w-4 shrink-0 text-slate-400" />
          {!sidebarCollapsed && <span>Help & Documentation</span>}
        </NavLink>

        <div className="flex items-center gap-2.5 rounded-lg bg-white/[0.04] px-2.5 py-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#059669] text-xs font-semibold text-white">
            {user?.avatar_initials || 'WW'}
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-white">{user?.full_name}</p>
              <p className="truncate text-[11px] text-slate-400 capitalize">
                {user?.role.replace('_', ' ')}
              </p>
            </div>
          )}
          {!sidebarCollapsed && (
            <button
              onClick={handleLogout}
              title="Log out"
              className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-red-400 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-[#F5F7FA] text-[#0B1628] dark:bg-[#09111E] dark:text-[#F1F5F9]">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden shrink-0 border-r border-[#17253B] transition-[width] duration-200 lg:block sticky top-0 h-screen',
          sidebarCollapsed ? 'w-[68px]' : 'w-[248px]'
        )}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-[#0B1628]/60 backdrop-blur-[1px]" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 w-[264px] max-w-[82vw] border-r border-[#17253B]">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Top Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#E2E8F0] bg-white/95 px-4 backdrop-blur lg:px-8 dark:border-[#1E2B3D] dark:bg-[#0F1A2B]/95">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
              <span className="hidden sm:inline text-[#64748B] dark:text-slate-400 truncate max-w-[180px]">
                {activeBusiness?.name || 'WattWise AI'}
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-600">/</span>
              <h1 className="truncate font-semibold tracking-tight text-[#0B1628] dark:text-white">
                {pageTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Global Search */}
            <form onSubmit={handleSearchSubmit} className="relative hidden xl:block">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search bills, meters..."
                className="w-44 rounded-lg border border-[#E2E8F0] bg-[#F5F7FA] py-1.5 pl-8 pr-3 text-xs text-[#0B1628] placeholder:text-slate-400 focus:border-[#059669] focus:bg-white focus:outline-none dark:border-[#1E2B3D] dark:bg-[#0B1628] dark:text-slate-100"
              />
            </form>

            {/* Branch selector */}
            <select
              aria-label="Branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="hidden md:block max-w-[160px] truncate rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0B1628] focus:border-[#059669] focus:outline-none dark:border-[#1E2B3D] dark:bg-[#0B1628] dark:text-slate-100 cursor-pointer"
            >
              <option value="">All Branches</option>
              {branches.map((br) => (
                <option key={br.id} value={br.id}>
                  {br.name}
                </option>
              ))}
            </select>

            {/* Date range */}
            <select
              aria-label="Date range"
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as DatePreset)}
              className="hidden lg:block rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0B1628] focus:border-[#059669] focus:outline-none dark:border-[#1E2B3D] dark:bg-[#0B1628] dark:text-slate-100 cursor-pointer"
            >
              <option value="6m">Last 6M</option>
              <option value="12m">Last 12M</option>
              <option value="24m">Last 24M</option>
              <option value="36m">Last 36M</option>
            </select>

            {/* Notifications popover */}
            <div className="relative">
              <button
                onClick={() => setNotifOpen((o) => !o)}
                aria-label="Notifications"
                className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-[#0B1628] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {(notifData?.unread_count ?? 0) > 0 && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#D97706]" />
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-[#E2E8F0] bg-white p-3 shadow-lg z-40 dark:border-[#1E2B3D] dark:bg-[#0F1A2B]">
                  <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0] dark:border-[#1E2B3D]">
                    <span className="text-xs font-semibold text-[#0B1628] dark:text-white">Notifications</span>
                    <button onClick={() => { setNotifOpen(false); navigate('/notifications'); }} className="text-xs font-medium text-[#059669] hover:underline cursor-pointer">
                      View all
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#1E2B3D]">
                    {(notifData?.items || []).slice(0, 5).map((n) => (
                      <button
                        key={n.id}
                        onClick={async () => {
                          await orgService.markNotificationRead(n.id);
                          qc.invalidateQueries({ queryKey: ['notifications', businessId] });
                          setNotifOpen(false);
                          if (n.link_path) navigate(n.link_path);
                        }}
                        className="w-full text-left py-2.5 px-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <p className="text-xs font-semibold text-[#0B1628] dark:text-slate-100">{n.title}</p>
                        <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5 line-clamp-2">{n.message}</p>
                        <p className="text-[10px] text-slate-400 mt-1">{formatDateDDMMMYYYY(n.created_at.slice(0, 10))}</p>
                      </button>
                    ))}
                    {(!notifData?.items || notifData.items.length === 0) && (
                      <p className="py-6 text-center text-xs text-slate-400">No notifications yet.</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Theme toggle */}
            <button
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-[#0B1628] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
            >
              {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>

            {/* Primary header CTA: Ask AI */}
            <button
              onClick={() => navigate('/assistant')}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-[#0B1628] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1A2B45] transition-colors whitespace-nowrap shrink-0 cursor-pointer dark:bg-[#059669] dark:hover:bg-[#10B981]"
            >
              <MessageSquare className="h-3.5 w-3.5 text-[#10B981] dark:text-white" />
              Ask AI
            </button>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="flex-1 px-4 py-6 lg:px-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
