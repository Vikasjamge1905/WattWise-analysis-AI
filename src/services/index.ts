import { api } from '@/src/lib/api';
import type { Bill, Branch, Business, DashboardSummary, NotificationItem, User, UserRole, ValidationIssue } from '@/src/types/api';

export const authService = {
  login: (email: string, password: string) =>
    api.post<{ token: string; user: User }>('/auth/login', { email, password }).then((r) => r.data),
  demoLogin: (role: UserRole = 'admin') =>
    api.post<{ token: string; user: User; demo_mode: boolean }>('/auth/demo-login', { role }).then((r) => r.data),
  register: (payload: { full_name: string; email: string; password: string; business_name?: string; industry?: string }) =>
    api.post<{ token: string; user: User }>('/auth/register', payload).then((r) => r.data),
  forgotPassword: (email: string) =>
    api.post<{ message: string; reset_token_preview?: string }>('/auth/forgot-password', { email }).then((r) => r.data),
  resetPassword: (token: string, new_password: string) =>
    api.post<{ message: string }>('/auth/reset-password', { token, new_password }).then((r) => r.data),
  logout: () => api.post('/auth/logout').then((r) => r.data),
  me: () => api.get<{ user: User; demo_mode: boolean }>('/auth/me').then((r) => r.data),
};

export const orgService = {
  getBusinesses: () => api.get<{ items: Business[] }>('/businesses').then((r) => r.data.items),
  createBusiness: (payload: { name: string; industry: string; gst_number?: string; headquarters_city?: string }) =>
    api.post<Business>('/businesses', payload).then((r) => r.data),
  getBranches: (businessId: string, includeArchived = false) =>
    api.get<{ items: Branch[] }>('/branches', { params: { business_id: businessId, include_archived: includeArchived } }).then((r) => r.data.items),
  createBranch: (payload: Partial<Branch> & { business_id: string }) =>
    api.post<Branch>('/branches', payload).then((r) => r.data),
  updateBranch: (id: string, payload: Partial<Branch>) =>
    api.patch<Branch>(`/branches/${id}`, payload).then((r) => r.data),
  archiveBranch: (id: string) => api.delete(`/branches/${id}`).then((r) => r.data),
  getNotifications: (businessId: string) =>
    api.get<{ items: NotificationItem[]; unread_count: number }>('/notifications', { params: { business_id: businessId } }).then((r) => r.data),
  markNotificationRead: (id: string) => api.patch(`/notifications/${id}/read`).then((r) => r.data),
};

export const dashboardService = {
  getSummary: (params: { business_id: string; branch_id?: string; from?: string; to?: string }) =>
    api.get<DashboardSummary>('/dashboard/summary', { params }).then((r) => r.data),
  getConsumption: (params: { business_id: string; branch_id?: string }) =>
    api.get('/dashboard/consumption', { params }).then((r) => r.data),
  getExpenses: (params: { business_id: string; branch_id?: string }) =>
    api.get('/dashboard/expenses', { params }).then((r) => r.data),
  getInsights: (params: { business_id: string }) =>
    api.get('/dashboard/insights', { params }).then((r) => r.data),
  getRecentBills: (params: { business_id: string; branch_id?: string }) =>
    api.get<{ items: Bill[] }>('/dashboard/recent-bills', { params }).then((r) => r.data.items),
};

export const billService = {
  list: (params: Record<string, string | number | undefined>) =>
    api.get<{ items: Bill[]; total: number; page: number; page_size: number; total_pages: number }>('/bills', { params }).then((r) => r.data),
  getById: (id: string) => api.get<Bill>(`/bills/${id}`).then((r) => r.data),
  upload: (formData: FormData) => api.post('/bills/upload', formData).then((r) => r.data),
  importCsv: (formData: FormData) => api.post('/bills/import-csv', formData).then((r) => r.data),
  getJob: (jobId: string) => api.get(`/jobs/${jobId}`).then((r) => r.data),
  update: (id: string, payload: Record<string, unknown>) => api.patch<Bill>(`/bills/${id}`, payload).then((r) => r.data),
  approve: (id: string) => api.post<Bill>(`/bills/${id}/approve`).then((r) => r.data),
  reject: (id: string, reason?: string) => api.post<Bill>(`/bills/${id}/reject`, { reason }).then((r) => r.data),
  retry: (id: string) => api.post(`/bills/${id}/retry`).then((r) => r.data),
  archive: (id: string) => api.delete(`/bills/${id}`).then((r) => r.data),
};

export const qualityService = {
  getSummary: (businessId: string) => api.get('/quality/summary', { params: { business_id: businessId } }).then((r) => r.data),
  getIssues: (params: { business_id: string; severity?: string; status?: string }) =>
    api.get<{ items: ValidationIssue[] }>('/quality/issues', { params }).then((r) => r.data.items),
  updateIssue: (id: string, review_status: string) => api.patch(`/quality/issues/${id}`, { review_status }).then((r) => r.data),
  revalidateBill: (billId: string) => api.post(`/quality/validate/${billId}`).then((r) => r.data),
};
