import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ComposedChart, Line, Scatter, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { anomalyService } from '@/src/services/intelligence';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card, EmptyState, Select, StatusText } from '@/src/components/ui/Primitives';
import { formatDateDDMMMYYYY, formatKwh, formatPct } from '@/src/utils/format';

export function AnomaliesPage() {
  const { businessId, branchId, user } = useAppStore();
  const qc = useQueryClient();
  const canEdit = user?.role === 'admin' || user?.role === 'energy_manager';

  const [statusFilter, setStatusFilter] = useState('');
  const [running, setRunning] = useState(false);

  const { data: summary } = useQuery({
    queryKey: ['anomaly-summary', businessId],
    queryFn: () => anomalyService.getSummary(businessId),
    enabled: Boolean(businessId),
  });

  const { data } = useQuery({
    queryKey: ['anomalies', businessId, branchId, statusFilter],
    queryFn: () => anomalyService.list({ business_id: businessId, branch_id: branchId || undefined, status: statusFilter || undefined }),
    enabled: Boolean(businessId),
  });

  const handleRun = async () => {
    setRunning(true);
    try {
      const res = await anomalyService.detect({ business_id: businessId, branch_id: branchId || null });
      toast.success(`Detection finished: ${res.detected_count} new anomalies flagged.`);
      qc.invalidateQueries({ queryKey: ['anomalies'] });
      qc.invalidateQueries({ queryKey: ['anomaly-summary'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setRunning(false);
    }
  };

  const handleStatus = async (id: string, nextStatus: string) => {
    try {
      await anomalyService.updateStatus(id, nextStatus);
      toast.success(`Anomaly status updated to ${nextStatus.replace('_', ' ')}.`);
      qc.invalidateQueries({ queryKey: ['anomalies'] });
      qc.invalidateQueries({ queryKey: ['anomaly-summary'] });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const chartData = (data?.chart_series || []).slice(-36).map((pt: any) => ({
    label: `${pt.billing_month} (${pt.branch_name.split(' ')[0]})`,
    normal_kwh: pt.consumption_kwh,
    anomaly_kwh: pt.anomaly_id ? pt.consumption_kwh : null,
  }));

  const items = data?.items || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Anomaly Detection</h2>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            Multivariate Isolation Forest combined with seasonal baseline and effective-rate threshold rules.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            <option value="open">Open</option>
            <option value="investigating">Investigating</option>
            <option value="confirmed">Confirmed</option>
            <option value="false_positive">False Positive</option>
            <option value="resolved">Resolved</option>
          </Select>
          {canEdit && (
            <Button size="sm" onClick={handleRun} disabled={running}>
              <RefreshCw className={`h-3.5 w-3.5 ${running ? 'animate-spin' : ''}`} />
              Run Detection
            </Button>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Total Anomalies</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{summary?.total ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Critical Severity</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#EF4444]">{summary?.critical ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Open Investigations</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#D97706]">{summary?.open_investigations ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Resolved</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#059669]">{summary?.resolved ?? 0}</p>
        </Card>
      </div>

      {/* Anomaly Overlay Chart */}
      <Card>
        <h3 className="text-sm font-semibold mb-1">Observations & Flagged Anomalies</h3>
        <p className="text-xs text-[#64748B] mb-4">Red markers highlight observations flagged by Isolation Forest or seasonal deviation rules</p>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.6} />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748B' }} interval="preserveStartEnd" />
              <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
              <Tooltip formatter={(v: any) => formatKwh(Number(v))} />
              <Legend />
              <Line type="monotone" dataKey="normal_kwh" name="Consumption (kWh)" stroke="#059669" strokeWidth={1.8} dot={{ r: 2 }} />
              <Scatter dataKey="anomaly_kwh" name="Flagged Anomaly" fill="#EF4444" />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* Investigation Table */}
      <Card className="p-0 overflow-hidden">
        {items.length === 0 ? (
          <div className="p-6">
            <EmptyState title="No anomalies match your filter" description="Run detection or clear filters to inspect all records." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-slate-50/60 text-xs text-[#64748B] dark:border-[#1E293B] dark:bg-slate-900/40">
                <tr>
                  <th className="py-3 px-4 font-medium">Branch / Month</th>
                  <th className="py-3 px-3 font-medium">Type & Evidence</th>
                  <th className="py-3 px-3 text-right font-medium">Expected / Actual</th>
                  <th className="py-3 px-3 text-right font-medium">Deviation</th>
                  <th className="py-3 px-3 font-medium">Severity</th>
                  <th className="py-3 px-4 font-medium">Investigation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
                {items.map((a: any) => (
                  <tr key={a.id}>
                    <td className="py-3 px-4 align-top whitespace-nowrap">
                      <p className="text-xs font-semibold">{a.branch_name}</p>
                      <p className="text-[11px] text-[#64748B]">{formatDateDDMMMYYYY(a.billing_month)}</p>
                    </td>
                    <td className="py-3 px-3 align-top max-w-md">
                      <p className="text-xs font-semibold">{a.anomaly_type} · <span className="font-normal text-[#64748B]">{a.detector}</span></p>
                      <p className="text-[11px] text-[#64748B] mt-0.5">{a.evidence}</p>
                      <p className="text-[11px] text-[#059669] mt-0.5">{a.recommended_action}</p>
                    </td>
                    <td className="py-3 px-3 align-top text-right text-xs tabular-nums whitespace-nowrap">
                      <p>{formatKwh(a.actual_kwh)}</p>
                      <p className="text-[11px] text-[#64748B]">Exp {formatKwh(a.expected_kwh)}</p>
                    </td>
                    <td className="py-3 px-3 align-top text-right text-xs font-semibold tabular-nums whitespace-nowrap">
                      {formatPct(a.deviation_pct)}
                    </td>
                    <td className="py-3 px-3 align-top"><StatusText status={a.severity} /></td>
                    <td className="py-3 px-4 align-top">
                      {canEdit ? (
                        <Select value={a.status} onChange={(e) => handleStatus(a.id, e.target.value)} className="text-xs py-1 px-2">
                          <option value="open">Open</option>
                          <option value="investigating">Investigating</option>
                          <option value="confirmed">Confirmed</option>
                          <option value="false_positive">False Positive</option>
                          <option value="resolved">Resolved</option>
                        </Select>
                      ) : (
                        <StatusText status={a.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
