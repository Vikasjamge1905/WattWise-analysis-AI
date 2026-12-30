import axios from 'axios';
import { useAppStore } from '@/src/stores/appStore';

function resolveApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || '').trim();
  if (!configured) return '/api/v1';

  if (configured.startsWith('/')) return configured.replace(/\/+$/, '');

  try {
    const parsed = new URL(configured);
    const isLoopback =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '0.0.0.0' ||
      parsed.hostname === '::1';
    const pageHost = typeof window !== 'undefined' ? window.location.hostname : '';
    const pageIsLocal = pageHost === 'localhost' || pageHost === '127.0.0.1';
    const isMixedContent =
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      parsed.protocol === 'http:';

    if ((isLoopback && !pageIsLocal) || isMixedContent) {
      return '/api/v1';
    }
    return configured.replace(/\/+$/, '');
  } catch {
    return '/api/v1';
  }
}

const baseURL = resolveApiBaseUrl();

export const api = axios.create({
  baseURL,
  timeout: 45000,
});

api.interceptors.request.use((config) => {
  const token = useAppStore.getState().token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err?.response?.status === 401 && !err.config?.url?.includes('/auth/login')) {
      useAppStore.getState().clearAuth();
    }
    const msg =
      err?.response?.data?.error ||
      (!err?.response && err?.message === 'Network Error'
        ? 'Unable to reach the server. Please refresh the page and try again.'
        : err?.message) ||
      'Request failed';
    return Promise.reject(new Error(msg));
  }
);

export async function downloadAuthedFile(urlPath: string, filename: string): Promise<void> {
  const res = await api.get(urlPath, { responseType: 'blob' });
  const blobUrl = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
}
