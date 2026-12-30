import { create } from 'zustand';
import type { User } from '@/src/types/api';

export type DatePreset = '6m' | '12m' | '24m' | '36m';

interface AppState {
  token: string | null;
  user: User | null;
  businessId: string;
  branchId: string;
  datePreset: DatePreset;
  globalSearch: string;
  theme: 'light' | 'dark';
  sidebarCollapsed: boolean;
  mobileMenuOpen: boolean;

  setAuth: (token: string, user: User) => void;
  clearAuth: () => void;
  setBusinessId: (id: string) => void;
  setBranchId: (id: string) => void;
  setDatePreset: (p: DatePreset) => void;
  setGlobalSearch: (s: string) => void;
  toggleTheme: () => void;
  toggleSidebar: () => void;
  setMobileMenuOpen: (open: boolean) => void;
}

const initialTheme: 'light' | 'dark' =
  typeof window !== 'undefined' && window.localStorage.getItem('wattwise_theme') === 'dark' ? 'dark' : 'light';

if (typeof document !== 'undefined') {
  document.documentElement.classList.toggle('dark', initialTheme === 'dark');
}

export const useAppStore = create<AppState>((set) => ({
  // Session token kept strictly in JS memory
  token: null,
  user: null,
  businessId: '',
  branchId: '',
  datePreset: '12m',
  globalSearch: '',
  theme: initialTheme,
  sidebarCollapsed: false,
  mobileMenuOpen: false,

  setAuth: (token, user) =>
    set((s) => ({
      token,
      user,
      businessId: s.businessId && user.business_ids.includes(s.businessId) ? s.businessId : user.business_ids[0] || '',
    })),
  clearAuth: () => set({ token: null, user: null, businessId: '', branchId: '' }),
  setBusinessId: (businessId) => set({ businessId, branchId: '' }),
  setBranchId: (branchId) => set({ branchId }),
  setDatePreset: (datePreset) => set({ datePreset }),
  setGlobalSearch: (globalSearch) => set({ globalSearch }),
  toggleTheme: () =>
    set((s) => {
      const next = s.theme === 'light' ? 'dark' : 'light';
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('dark', next === 'dark');
      }
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('wattwise_theme', next);
      }
      return { theme: next };
    }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setMobileMenuOpen: (mobileMenuOpen) => set({ mobileMenuOpen }),
}));

export function getPresetRange(preset: DatePreset): { from: string; to: string } {
  const to = '2026-11';
  const monthsBack = preset === '6m' ? 5 : preset === '12m' ? 11 : preset === '24m' ? 23 : 35;
  const [y, m] = to.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - monthsBack, 1));
  const from = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return { from, to };
}
