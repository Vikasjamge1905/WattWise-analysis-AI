import { api } from '@/src/lib/api';

export const analyticsService = {
  getConsumption: (params: Record<string, string | undefined>) =>
    api.get('/analytics/consumption', { params }).then((r) => r.data),
  getBranches: (businessId: string) =>
    api.get('/analytics/branches', { params: { business_id: businessId } }).then((r) => r.data.items),
  getSeasonality: (params: { business_id: string; branch_id?: string }) =>
    api.get('/analytics/seasonality', { params }).then((r) => r.data),
};

export const forecastService = {
  train: (payload: { business_id: string; branch_id?: string | null; horizon_months: number }) =>
    api.post('/forecast/train', payload).then((r) => r.data),
  predict: (payload: { business_id: string; branch_id?: string | null; model_id?: string | null; horizon_months: number }) =>
    api.post('/forecast/predict', payload).then((r) => r.data),
  getModels: (params: { business_id: string; branch_id?: string }) =>
    api.get('/forecast/models', { params }).then((r) => r.data.items),
  getComparison: (params: { business_id: string; branch_id?: string }) =>
    api.get('/forecast/comparison', { params }).then((r) => r.data),
  getHistory: (businessId: string) =>
    api.get('/forecast/history', { params: { business_id: businessId } }).then((r) => r.data.items),
};

export const budgetService = {
  getSummary: (params: { business_id: string; branch_id?: string }) =>
    api.get('/budgets/summary', { params }).then((r) => r.data),
  list: (businessId: string) =>
    api.get('/budgets', { params: { business_id: businessId } }).then((r) => r.data.items),
  create: (payload: Record<string, unknown>) => api.post('/budgets', payload).then((r) => r.data),
  update: (id: string, payload: Record<string, unknown>) => api.patch(`/budgets/${id}`, payload).then((r) => r.data),
  remove: (id: string) => api.delete(`/budgets/${id}`).then((r) => r.data),
  simulate: (payload: Record<string, unknown>) => api.post('/budgets/simulate', payload).then((r) => r.data),
  getTariffs: (businessId: string) => api.get('/tariffs', { params: { business_id: businessId } }).then((r) => r.data.items),
  createTariff: (payload: Record<string, unknown>) => api.post('/tariffs', payload).then((r) => r.data),
  calculateTariff: (payload: Record<string, unknown>) => api.post('/tariffs/calculate', payload).then((r) => r.data),
};

export const anomalyService = {
  list: (params: { business_id: string; branch_id?: string; status?: string }) =>
    api.get('/anomalies', { params }).then((r) => r.data),
  getSummary: (businessId: string) =>
    api.get('/anomalies/summary', { params: { business_id: businessId } }).then((r) => r.data),
  detect: (payload: { business_id: string; branch_id?: string | null }) =>
    api.post('/anomalies/detect', payload).then((r) => r.data),
  updateStatus: (id: string, status: string) =>
    api.patch(`/anomalies/${id}`, { status }).then((r) => r.data),
};

export const chatService = {
  send: (payload: { business_id: string; session_id?: string; message: string }) =>
    api.post('/chat', payload).then((r) => r.data),
  getSessions: (businessId: string) =>
    api.get('/chat/sessions', { params: { business_id: businessId } }).then((r) => r.data.items),
  getSession: (id: string) => api.get(`/chat/sessions/${id}`).then((r) => r.data),
  deleteSession: (id: string) => api.delete(`/chat/sessions/${id}`).then((r) => r.data),
  feedback: (messageId: string, feedback: 'up' | 'down' | null) =>
    api.patch(`/chat/messages/${messageId}/feedback`, { feedback }).then((r) => r.data),
};

export const evaluationService = {
  getOcr: (businessId: string) => api.get('/evaluation/ocr', { params: { business_id: businessId } }).then((r) => r.data),
  getForecasting: (businessId: string) => api.get('/evaluation/forecasting', { params: { business_id: businessId } }).then((r) => r.data.items),
  getLlm: (businessId: string) => api.get('/evaluation/llm', { params: { business_id: businessId } }).then((r) => r.data),
  run: (businessId: string) => api.post('/evaluation/run', { business_id: businessId }).then((r) => r.data),
};
