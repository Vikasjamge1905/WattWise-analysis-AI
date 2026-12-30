import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { useAppStore } from '@/src/stores/appStore';
import { AppShell } from '@/src/components/layout/AppShell';
import { AuthPage } from '@/src/pages/AuthPage';
import { DashboardPage } from '@/src/pages/DashboardPage';
import { UploadBillsPage } from '@/src/pages/UploadBillsPage';
import { BillHistoryPage } from '@/src/pages/BillHistoryPage';
import { BillReviewPage } from '@/src/pages/BillReviewPage';
import { QualityCheckPage } from '@/src/pages/QualityCheckPage';
import { AnalyticsPage } from '@/src/pages/AnalyticsPage';
import { ForecastPage } from '@/src/pages/ForecastPage';
import { BudgetPlannerPage } from '@/src/pages/BudgetPlannerPage';
import { AnomaliesPage } from '@/src/pages/AnomaliesPage';
import { AssistantPage } from '@/src/pages/AssistantPage';
import { EvaluationPage } from '@/src/pages/EvaluationPage';
import { BranchManagementPage } from '@/src/pages/BranchManagementPage';
import { DocsPage, NotificationsPage, SettingsPage } from '@/src/pages/SystemPages';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const token = useAppStore((s) => s.token);
  if (!token) return <Navigate to="/login" replace />;
  return <AppShell>{children}</AppShell>;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<AuthPage />} />
          <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
          <Route path="/upload" element={<ProtectedRoute><UploadBillsPage /></ProtectedRoute>} />
          <Route path="/bills" element={<ProtectedRoute><BillHistoryPage /></ProtectedRoute>} />
          <Route path="/bills/:id" element={<ProtectedRoute><BillReviewPage /></ProtectedRoute>} />
          <Route path="/quality-check" element={<ProtectedRoute><QualityCheckPage /></ProtectedRoute>} />
          <Route path="/analytics" element={<ProtectedRoute><AnalyticsPage /></ProtectedRoute>} />
          <Route path="/forecast" element={<ProtectedRoute><ForecastPage /></ProtectedRoute>} />
          <Route path="/budget" element={<ProtectedRoute><BudgetPlannerPage /></ProtectedRoute>} />
          <Route path="/anomalies" element={<ProtectedRoute><AnomaliesPage /></ProtectedRoute>} />
          <Route path="/assistant" element={<ProtectedRoute><AssistantPage /></ProtectedRoute>} />
          <Route path="/evaluation" element={<ProtectedRoute><EvaluationPage /></ProtectedRoute>} />
          <Route path="/branches" element={<ProtectedRoute><BranchManagementPage /></ProtectedRoute>} />
          <Route path="/notifications" element={<ProtectedRoute><NotificationsPage /></ProtectedRoute>} />
          <Route path="/settings" element={<ProtectedRoute><SettingsPage /></ProtectedRoute>} />
          <Route path="/docs" element={<ProtectedRoute><DocsPage /></ProtectedRoute>} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster position="top-right" richColors closeButton />
    </QueryClientProvider>
  );
}
