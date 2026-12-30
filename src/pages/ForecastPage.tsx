import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ComposedChart, Area, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { toast } from 'sonner';
import { Play, RefreshCw } from 'lucide-react';
import { forecastService } from '@/src/services/intelligence';
import { useAppStore } from '@/src/stores/appStore';
import { Button, Card, Select, StatusText } from '@/src/components/ui/Primitives';
import { formatDateDDMMMYYYY, formatINR, formatKwh } from '@/src/utils/format';

export function ForecastPage() {
  const { businessId, branchId, user } = useAppStore();
  const qc = useQueryClient();
  const canTrain = user?.role === 'admin' || user?.role === 'energy_manager';

  const [horizon, setHorizon] = useState(6);
  const [training, setTraining] = useState(false);
  const [predicting, setPredicting] = useState(false);

  const { data: comparison } = useQuery({
    queryKey: ['forecast-comparison', businessId, branchId],
    queryFn: () => forecastService.getComparison({ business_id: businessId, branch_id: branchId || undefined }),
    enabled: Boolean(businessId),
  });

  const { data: models = [] } = useQuery({
    queryKey: ['forecast-models', businessId, branchId],
    queryFn: () => forecastService.getModels({ business_id: businessId, branch_id: branchId || undefined }),
    enabled: Boolean(businessId),
  });

  const bestModel = models.find((m: any) => m.is_best) || models[0];

  const handleTrain = async () => {
    setTraining(true);
    try {
      const res = await forecastService.train({
        business_id: businessId,
        branch_id: branchId || null,
        horizon_months: horizon,
      });
      toast.success(`Trained and compared ${res.models.length} models using walk-forward validation.`);
      qc.invalidateQueries({ queryKey: ['forecast-models'] });
      qc.invalidateQueries({ queryKey: ['forecast-comparison'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setTraining(false);
    }
  };

  const handlePredict = async (modelId?: string) => {
    setPredicting(true);
    try {
      await forecastService.predict({
        business_id: businessId,
        branch_id: branchId || null,
        model_id: modelId || bestModel?.id,
        horizon_months: horizon,
      });
      toast.success(`Generated ${horizon}-month forecast.`);
      qc.invalidateQueries({ queryKey: ['forecast-comparison'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setPredicting(false);
    }
  };

  const combinedChart = [
    ...(comparison?.history || []).map((h: any) => ({
      month: h.month,
      actual_kwh: h.actual_kwh,
      predicted_kwh: null,
      interval: null,
    })),
    ...(comparison?.forecast?.values || []).map((v: any) => ({
      month: v.forecast_month,
      actual_kwh: null,
      predicted_kwh: v.predicted_kwh,
      interval: [v.lower_kwh, v.upper_kwh],
      estimated_cost_inr: v.estimated_cost_inr,
    })),
  ];

  const forecastValues = comparison?.forecast?.values || [];
  const nextMonth = forecastValues[0];
  const totalPredKwh = forecastValues.reduce((s: number, v: any) => s + v.predicted_kwh, 0);
  const totalPredCost = forecastValues.reduce((s: number, v: any) => s + v.estimated_cost_inr, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Consumption Forecast</h2>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            Chronological walk-forward validation across 5 time-series models (zero data leakage).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={String(horizon)} onChange={(e) => setHorizon(Number(e.target.value))}>
            <option value="1">Next 1 Month</option>
            <option value="3">Next 3 Months</option>
            <option value="6">Next 6 Months</option>
            <option value="12">Next 12 Months</option>
          </Select>
          {canTrain && (
            <>
              <Button variant="secondary" size="sm" onClick={handleTrain} disabled={training}>
                <RefreshCw className={`h-3.5 w-3.5 ${training ? 'animate-spin' : ''}`} />
                {training ? 'Training...' : 'Train & Compare'}
              </Button>
              <Button size="sm" onClick={() => handlePredict()} disabled={predicting}>
                <Play className="h-3.5 w-3.5" />
                {predicting ? 'Forecasting...' : 'Generate Forecast'}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Horizon Total Consumption</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{formatKwh(totalPredKwh)}</p>
          <p className="text-xs text-[#64748B] mt-0.5">Next {forecastValues.length} months</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Estimated Horizon Cost</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{formatINR(totalPredCost, true)}</p>
          <p className="text-xs text-[#64748B] mt-0.5">Estimated, not guaranteed</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Next Month Range</p>
          <p className="mt-1 text-lg font-bold tabular-nums">
            {nextMonth ? `${formatKwh(nextMonth.lower_kwh)} – ${formatKwh(nextMonth.upper_kwh)}` : '—'}
          </p>
          <p className="text-xs text-[#64748B] mt-0.5">90% residual interval</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#64748B]">Best Model (lowest RMSE)</p>
          <p className="mt-1 text-sm font-bold text-[#059669] truncate">{bestModel?.model_name || 'Not trained'}</p>
          <p className="text-xs text-[#64748B] mt-0.5">
            {bestModel?.trained_at ? `Trained ${formatDateDDMMMYYYY(bestModel.trained_at.slice(0, 10))}` : ''}
          </p>
        </Card>
      </div>

      {/* Main Forecast Chart with Prediction Interval */}
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Historical Consumption vs Future Forecast</h3>
            <p className="text-xs text-[#64748B]">
              Shaded band indicates out-of-sample residual uncertainty interval
            </p>
          </div>
          {comparison?.forecast?.tariff_assumption?.tariff_name && (
            <span className="text-xs text-[#64748B]">
              Tariff: {comparison.forecast.tariff_assumption.tariff_name} (₹{comparison.forecast.tariff_assumption.effective_rate_per_kwh}/kWh eff.)
            </span>
          )}
        </div>
        <div className="h-80">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={combinedChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.6} />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => formatDateDDMMMYYYY(v)} />
              <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
              <Tooltip labelFormatter={(l) => formatDateDDMMMYYYY(String(l))} />
              <Legend />
              <Area type="monotone" dataKey="interval" name="90% Interval" fill="#DBEAFE" stroke="none" />
              <Line type="monotone" dataKey="actual_kwh" name="Actual kWh" stroke="#065F46" strokeWidth={2.2} dot={{ r: 2.5 }} />
              <Line type="monotone" dataKey="predicted_kwh" name="Predicted kWh" stroke="#3B82F6" strokeWidth={2.2} strokeDasharray="5 4" dot={{ r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* Model Validation & Feature Importance */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <h3 className="text-sm font-semibold mb-1">Walk-Forward Validation ({bestModel?.model_name})</h3>
          <p className="text-xs text-[#64748B] mb-4">Out-of-sample actual vs predicted test window</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bestModel?.validation_points || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.6} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => formatDateDDMMMYYYY(v)} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip formatter={(v: any) => formatKwh(Number(v))} />
                <Legend />
                <Bar dataKey="actual" name="Actual" fill="#065F46" radius={[4, 4, 0, 0]} />
                <Bar dataKey="predicted" name="Predicted" fill="#3B82F6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <h3 className="text-sm font-semibold mb-1">Feature Importance</h3>
          <p className="text-xs text-[#64748B] mb-4">Relative contribution of causal lag & seasonal features</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(bestModel?.feature_importance || []).slice(0, 7)} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" strokeOpacity={0.5} horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} unit="%" />
                <YAxis type="category" dataKey="feature" width={135} tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip formatter={(v: any) => `${v}%`} />
                <Bar dataKey="importance" fill="#10B981" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Model Comparison Table */}
      <Card className="p-0 overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B]">
          <h3 className="text-sm font-semibold">Out-of-Sample Model Performance Comparison</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#E2E8F0] bg-slate-50/60 text-xs text-[#64748B] dark:border-[#1E293B] dark:bg-slate-900/40">
              <tr>
                <th className="py-2.5 px-5 font-medium">Model</th>
                <th className="py-2.5 px-3 text-right font-medium">MAE (kWh)</th>
                <th className="py-2.5 px-3 text-right font-medium">RMSE (kWh)</th>
                <th className="py-2.5 px-3 text-right font-medium">MAPE</th>
                <th className="py-2.5 px-3 text-right font-medium">WAPE</th>
                <th className="py-2.5 px-3 text-right font-medium">PI Coverage</th>
                <th className="py-2.5 px-3 font-medium">Selection</th>
                {canTrain && <th className="py-2.5 px-5 text-right font-medium">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
              {models.map((m: any) => (
                <tr key={m.id}>
                  <td className="py-3 px-5 text-xs font-semibold">{m.model_name}</td>
                  <td className="py-3 px-3 text-right text-xs tabular-nums">{m.mae?.toLocaleString('en-IN')}</td>
                  <td className="py-3 px-3 text-right text-xs tabular-nums font-medium">{m.rmse?.toLocaleString('en-IN')}</td>
                  <td className="py-3 px-3 text-right text-xs tabular-nums">{m.mape != null ? `${m.mape}%` : '—'}</td>
                  <td className="py-3 px-3 text-right text-xs tabular-nums">{m.wape}%</td>
                  <td className="py-3 px-3 text-right text-xs tabular-nums">{m.pi_coverage_pct}%</td>
                  <td className="py-3 px-3"><StatusText status={m.is_best ? 'approved' : 'open'} /></td>
                  {canTrain && (
                    <td className="py-3 px-5 text-right">
                      <Button variant="secondary" size="sm" onClick={() => handlePredict(m.id)}>Use Model</Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
